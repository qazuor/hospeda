/**
 * Factory for the real `NewsletterDeliveryService` wired with BullMQ,
 * the Brevo batch transport, and the campaign template renderer.
 *
 * Used by both the admin route singletons (campaign `send()` enqueues
 * BullMQ jobs through this service) and the embedded BullMQ worker
 * (`processBatch()` is driven from `apps/api/src/index.ts`).
 *
 * The factory is a lazy process-wide singleton: the first call constructs
 * a dedicated BullMQ Redis connection and wires up the delivery service
 * against it; subsequent calls return the cached instance. This matches
 * the existing notification-service singleton pattern in this app.
 *
 * Why a dedicated Redis connection (not the shared `getRedisClient()`):
 * BullMQ workers issue blocking commands (BRPOPLPUSH) that require the
 * underlying ioredis client to be configured with
 * `maxRetriesPerRequest: null` and `enableReadyCheck: false`. The shared
 * client in `apps/api/src/utils/redis.ts` is configured the opposite way
 * (fail-fast `maxRetriesPerRequest: 3`) for the auth-lockout and
 * notification-retry consumers. A dedicated BullMQ connection keeps both
 * camps happy.
 *
 * @module services/newsletter/delivery-factory
 */

import { render } from '@react-email/render';
import { applyEmailAttribution } from '@repo/email';
import {
    BrevoEmailTransport,
    createEmailClient,
    NewsletterCampaign,
    renderNewsletterEmail,
    renderTiptapEmailContent,
    sendBatch
} from '@repo/notifications';
import { NewsletterDeliveryService, type RenderCampaignEmailFn } from '@repo/service-core';
import type { ConnectionOptions } from 'bullmq';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import IORedis from 'ioredis';
import { getEmailSender } from '../../utils/email-sender.js';
import { env } from '../../utils/env.js';
import { apiLogger } from '../../utils/logger.js';
import { resolveFirstEditionNoticeCopy } from './first-edition-notice-copy.js';
import { resolveWhatsNewSeeAllLink } from './whats-new-see-all-link.js';

type CampaignRenderInput = Parameters<RenderCampaignEmailFn>[0];

/**
 * Renders the newsletter campaign template and applies the campaign attribution
 * (HOS-2359): campaign UTMs on own-origin links. There is no open pixel (HOS-2583).
 *
 * @param input - Subject, TipTap body HTML, unsubscribe URL, test flag and attribution
 * @returns The attributed HTML
 */
export async function renderAttributedCampaignEmail(input: CampaignRenderInput): Promise<string> {
    const {
        subject,
        bodyHtml,
        segments,
        unsubscribeUrl,
        scheduleOptOut,
        firstEditionNotice,
        seeAllLink,
        isTest,
        attribution
    } = input;
    // Async render through `@react-email/render` so the template gets the CSS
    // inlining + Tailwind passes that the sync `renderToStaticMarkup` path
    // skipped (SPEC-108 T-108-01).
    const element = NewsletterCampaign({
        subject,
        bodyHtml,
        segments,
        unsubscribeUrl,
        firstEditionNotice,
        seeAllLink,
        scheduleOptOut,
        isTest
    });
    return applyEmailAttribution({ html: await render(element), attribution }).html;
}

/**
 * Applies the campaign attribution to an already-rendered batch HTML (HOS-2359).
 *
 * @param input - The HTML and the campaign attribution
 * @returns The attributed HTML
 */
export function attributeCampaignHtml(input: {
    readonly html: string;
    readonly attribution: CampaignRenderInput['attribution'];
}): string {
    return applyEmailAttribution({ html: input.html, attribution: input.attribution }).html;
}

/** BullMQ queue name — must match `NewsletterDeliveryService.enqueueBatches()`. */
export const NEWSLETTER_DISPATCH_QUEUE_NAME = 'hospeda-newsletter-dispatch';

let cachedBullMQConnection: Redis | null = null;
let cachedQueue: Queue | null = null;
let cachedService: NewsletterDeliveryService | null = null;

/**
 * Returns the lazily-initialised ioredis connection dedicated to BullMQ.
 *
 * The connection is configured for BullMQ's blocking-command requirements
 * (`maxRetriesPerRequest: null`, `enableReadyCheck: false`) so workers can
 * issue `BRPOPLPUSH` without ioredis aborting on retry-count exhaustion.
 *
 * Returns `null` when `HOSPEDA_REDIS_URL` is unset (dev environments
 * without Docker, or staging before env vars are wired) so the caller
 * can decide to either skip startup or fall back to a stub.
 */
export function getBullMQConnection(): Redis | null {
    if (cachedBullMQConnection) return cachedBullMQConnection;
    if (!env.HOSPEDA_REDIS_URL) return null;

    cachedBullMQConnection = new IORedis(env.HOSPEDA_REDIS_URL, {
        // Required by BullMQ — workers use blocking commands that conflict
        // with the shared client's `maxRetriesPerRequest: 3`.
        maxRetriesPerRequest: null,
        // BullMQ recommends disabling the ready check because blocking
        // commands hold the connection open and the ready check probe
        // would race with them.
        enableReadyCheck: false,
        lazyConnect: false
    });

    cachedBullMQConnection.on('error', (err) => {
        apiLogger.error({ error: err.message }, 'BullMQ Redis connection error');
    });

    return cachedBullMQConnection;
}

/**
 * Returns the lazily-initialised BullMQ `Queue` for the newsletter dispatch.
 *
 * Returns `null` when no BullMQ connection can be established (Redis
 * unconfigured).
 */
export function getNewsletterDispatchQueue(): Queue | null {
    if (cachedQueue) return cachedQueue;
    const connection = getBullMQConnection();
    if (!connection) return null;
    // TYPE-WORKAROUND: pnpm resolves ioredis at two patch versions (apps/api uses 5.10.0; bullmq pulls 5.10.1). The runtime instance is structurally compatible with BullMQ's ConnectionOptions; the cast walks past the duplicated-type-identity friction.
    cachedQueue = new Queue(NEWSLETTER_DISPATCH_QUEUE_NAME, {
        connection: connection as unknown as ConnectionOptions
    });
    return cachedQueue;
}

/**
 * Returns the lazily-initialised real {@link NewsletterDeliveryService}.
 *
 * Constructed with the full production DI surface:
 * - BullMQ queue (for `enqueueBatches` from the admin route).
 * - `BrevoEmailTransport` (for `sendTestEmail`).
 * - `sendBatch` from `@repo/notifications` (for `processBatch`).
 * - TipTap renderer + React-email template renderer.
 * - HMAC + Brevo API + site URL config from env.
 *
 * Returns `null` when prerequisites (Redis URL, Brevo API key) are
 * missing — caller is responsible for falling back to a stub service.
 */
export function getNewsletterDeliveryService(): NewsletterDeliveryService | null {
    if (cachedService) return cachedService;

    if (!env.HOSPEDA_EMAIL_API_KEY) {
        apiLogger.warn('getNewsletterDeliveryService skipped — HOSPEDA_EMAIL_API_KEY unset.');
        return null;
    }

    const queue = getNewsletterDispatchQueue();
    if (!queue) {
        apiLogger.warn(
            'getNewsletterDeliveryService skipped — Redis connection unavailable (HOSPEDA_REDIS_URL unset).'
        );
        return null;
    }

    const emailClient = createEmailClient({ apiKey: env.HOSPEDA_EMAIL_API_KEY });
    const sender = getEmailSender();
    const senderEmail = sender.fromEmail;
    const senderName = sender.fromName;

    const emailTransport = new BrevoEmailTransport(emailClient, sender);

    cachedService = new NewsletterDeliveryService(
        { logger: apiLogger },
        {
            queue,
            // HOS-2359: the test-send transport forwards the campaign attribution
            // to `renderEmailBodies`.
            emailTransport: {
                send: async (input) => {
                    const result = await emailTransport.send({
                        ...input,
                        // TYPE-WORKAROUND: service-core declares OpaqueReactElement on its DI seam so it never imports react; the runtime value IS a real React element.
                        react: input.react as unknown as Parameters<
                            BrevoEmailTransport['send']
                        >[0]['react']
                    });
                    if (result.skipped) {
                        // HOS-2751: an explicit admin test send must say why nothing arrived.
                        throw new Error(
                            'Recipient is not in the email allowlist (HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST)'
                        );
                    }
                    return { messageId: result.messageId };
                }
            },
            sendBatchFn: sendBatch,
            renderTiptapEmailFn: ({ content }) =>
                renderTiptapEmailContent({ content: content as never }),
            renderCampaignEmailFn: renderAttributedCampaignEmail,
            firstEditionNoticeCopyFn: resolveFirstEditionNoticeCopy,
            whatsNewSeeAllLinkFn: resolveWhatsNewSeeAllLink,
            renderNewsletterEmailFn: renderNewsletterEmail,
            attributeCampaignHtmlFn: attributeCampaignHtml,
            buildCampaignReactElementFn: ({
                subject,
                bodyHtml,
                segments,
                unsubscribeUrl,
                scheduleOptOut,
                isTest
            }) =>
                NewsletterCampaign({
                    subject,
                    bodyHtml,
                    segments,
                    unsubscribeUrl,
                    scheduleOptOut,
                    isTest
                    // TYPE-WORKAROUND: service-core declares OpaqueReactElement (Record<string, unknown>) on its DI seam so it never has to import react; the runtime value IS a real React element.
                }) as unknown as Record<string, unknown>,
            apiKey: env.HOSPEDA_EMAIL_API_KEY,
            senderEmail,
            senderName,
            siteUrl: env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar',
            hmacSecret: env.HOSPEDA_NEWSLETTER_HMAC_SECRET,
            // HOS-2617: enables the RFC 8058 List-Unsubscribe one-click headers.
            apiUrl: env.HOSPEDA_API_URL
        }
    );

    return cachedService;
}

/**
 * Closes the cached BullMQ dispatch queue, the dedicated BullMQ Redis
 * connection, and drops the cached delivery-service singleton.
 *
 * Used by `gracefulShutdown` in apps/api/src/index.ts so the BullMQ side
 * of the connection pool is closed cleanly BEFORE the shared Redis client
 * is disconnected, avoiding stray "Connection closed" warnings.
 *
 * The Worker is closed separately by its host (see index.ts).
 *
 * Safe to call when nothing was constructed — no-op in that case.
 */
export async function closeNewsletterDispatchResources(): Promise<void> {
    if (cachedQueue) {
        try {
            await cachedQueue.close();
        } finally {
            cachedQueue = null;
        }
    }
    if (cachedBullMQConnection) {
        try {
            await cachedBullMQConnection.quit();
        } catch (err) {
            apiLogger.warn(
                { error: err instanceof Error ? err.message : String(err) },
                'BullMQ Redis connection.quit() failed; forcing disconnect'
            );
            cachedBullMQConnection.disconnect();
        } finally {
            cachedBullMQConnection = null;
        }
    }
    cachedService = null;
}

/**
 * Resets the cached singletons. **Only for tests.**
 */
export function _resetNewsletterDeliveryFactory(): void {
    cachedBullMQConnection = null;
    cachedQueue = null;
    cachedService = null;
}
