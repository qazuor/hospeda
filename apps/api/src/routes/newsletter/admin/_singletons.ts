/**
 * Lazy service singletons shared by the admin newsletter routes.
 *
 * Kept in their own module so campaigns.ts and future admin route files
 * can import them without circular imports, and so the test seam
 * (`_resetCampaignRouteSingletons`) has a single source of truth.
 *
 * @module routes/newsletter/admin/_singletons
 */

import { renderNewsletterEmail, renderTiptapEmailContent } from '@repo/notifications';
import { ServiceErrorCode } from '@repo/schemas';
import {
    NewsletterCampaignService,
    NewsletterScheduleAdminService,
    ServiceError
} from '@repo/service-core';
import type { INewsletterDeliveryService } from '@repo/service-core/services/newsletter/newsletter-campaign.service';
import { getNewsletterDeliveryService } from '../../../services/newsletter/delivery-factory';
import { createNewsletterDynamicSource } from '../../../services/newsletter/dynamic-source-factory';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { getDefaultNewsletterService, getDefaultUserService } from '../protected/_singletons';

let cachedCampaignService: NewsletterCampaignService | null = null;
let cachedScheduleService: NewsletterScheduleAdminService | null = null;
let sharedDelivery: INewsletterDeliveryService | undefined;
let sharedPort: ReturnType<typeof createNewsletterDynamicSource> | undefined;

/**
 * Stub delivery service used as the fallback when delivery prerequisites are missing.
 *
 * Triggered when `HOSPEDA_REDIS_URL` or `HOSPEDA_EMAIL_API_KEY` is unset.
 * Calls to `enqueueBatches` / `bulkSkipPending` / `sendTestEmail` surface
 * a SERVICE_UNAVAILABLE error so misconfigured environments fail visibly
 * instead of silently dropping work.
 */
const stubDeliveryService: INewsletterDeliveryService = {
    async sendTestEmailFromContent(_input) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            getDeliveryUnavailableMessage({
                emailApiKeyConfigured: Boolean(env.HOSPEDA_EMAIL_API_KEY)
            }),
            undefined,
            'DELIVERY_SERVICE_NOT_CONFIGURED'
        );
    },
    async enqueueBatches(_input) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            getDeliveryUnavailableMessage({
                emailApiKeyConfigured: Boolean(env.HOSPEDA_EMAIL_API_KEY)
            }),
            undefined,
            'BULLMQ_NOT_CONFIGURED'
        );
    },
    async bulkSkipPending(_input) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            getDeliveryUnavailableMessage({
                emailApiKeyConfigured: Boolean(env.HOSPEDA_EMAIL_API_KEY)
            }),
            undefined,
            'BULLMQ_NOT_CONFIGURED'
        );
    },
    async sendTestEmail(_input) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            getDeliveryUnavailableMessage({
                emailApiKeyConfigured: Boolean(env.HOSPEDA_EMAIL_API_KEY)
            }),
            undefined,
            'DELIVERY_SERVICE_NOT_CONFIGURED'
        );
    }
};

/** Describe the first missing dependency that prevents newsletter delivery. */
export function getDeliveryUnavailableMessage(input: {
    readonly emailApiKeyConfigured: boolean;
}): string {
    if (!input.emailApiKeyConfigured) {
        return 'Newsletter delivery service is not configured (HOSPEDA_EMAIL_API_KEY missing).';
    }
    return 'BullMQ dispatch queue is not available (Redis not configured).';
}

/**
 * Returns a process-wide {@link NewsletterCampaignService} instance.
 *
 * First call constructs the service with:
 * - The real {@link NewsletterDeliveryService} from the dispatch factory when
 *   Redis is available — this is the production path; `enqueueBatches` writes
 *   real BullMQ jobs and `sendTestEmail` uses the live Brevo transport.
 * - A stub delivery service that rejects all calls with SERVICE_UNAVAILABLE
 *   when Redis is unreachable — used in local dev without Docker and in tests.
 * - The shared {@link NewsletterSubscriberService} singleton from the
 *   protected routes (read-only `getEligibleForCampaign` does not need the
 *   HMAC secret).
 *
 * Subsequent calls reuse the cached instance.
 *
 * @throws {ServiceError} SERVICE_UNAVAILABLE when
 *   {@link env.HOSPEDA_NEWSLETTER_HMAC_SECRET} is unset (inherited from the
 *   subscriber service singleton).
 */
export async function getDefaultCampaignService(): Promise<NewsletterCampaignService> {
    if (cachedCampaignService) return cachedCampaignService;

    cachedCampaignService = new NewsletterCampaignService(
        { logger: apiLogger },
        {
            batchSize: env.HOSPEDA_NEWSLETTER_BATCH_SIZE,
            weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP,
            subscriberService: getDefaultNewsletterService(),
            deliveryService: getSharedDelivery(),
            dynamicSourcePort: getSharedPort()
        }
    );
    return cachedCampaignService;
}

function getSharedDelivery(): INewsletterDeliveryService {
    if (sharedDelivery) return sharedDelivery;
    let deliveryService: INewsletterDeliveryService = stubDeliveryService;
    try {
        // The factory now manages its own dedicated BullMQ Redis connection
        // (BullMQ requires `maxRetriesPerRequest: null` which is incompatible
        // with the shared client's fail-fast config). The factory returns
        // null when prerequisites are missing — we fall back to the stub.
        const real = getNewsletterDeliveryService();
        if (real) {
            deliveryService = real;
        } else {
            apiLogger.warn(
                `Newsletter delivery service falling back to stub: ${getDeliveryUnavailableMessage({ emailApiKeyConfigured: Boolean(env.HOSPEDA_EMAIL_API_KEY) })}`
            );
        }
    } catch (error) {
        apiLogger.error(
            'Failed to initialise NewsletterDeliveryService — falling back to stub',
            error instanceof Error ? error.message : String(error)
        );
    }

    sharedDelivery = deliveryService;
    return deliveryService;
}

function getSharedPort() {
    sharedPort ??= createNewsletterDynamicSource({ siteUrl: env.HOSPEDA_SITE_URL });
    return sharedPort;
}

/** Process-wide schedule service sharing campaign resolution and delivery dependencies. */
export function getDefaultScheduleService(): NewsletterScheduleAdminService {
    cachedScheduleService ??= new NewsletterScheduleAdminService(
        { logger: apiLogger },
        {
            weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP,
            port: getSharedPort(),
            deliveryService: {
                sendTestEmailFromContent: (input) =>
                    getSharedDelivery().sendTestEmailFromContent(input)
            },
            subscriberService: {
                getEligibleForCampaign: (input) =>
                    getDefaultNewsletterService().getEligibleForCampaign(input)
            },
            renderNewsletterEmailFn: renderNewsletterEmail,
            renderTiptapEmailFn: ({ content }) =>
                renderTiptapEmailContent({ content: content as never }),
            getActorEmail: async ({ actor }) => {
                const result = await getDefaultUserService().getById(actor, actor.id);
                if (result.error) throw new ServiceError(result.error.code, result.error.message);
                const email = result.data?.email;
                if (!email)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'No test recipient address available'
                    );
                return email;
            }
        }
    );
    return cachedScheduleService;
}

/**
 * Reset the cached campaign service singleton.
 *
 * Used by route tests so each `it()` starts with a clean slate.
 * **Never call from production code.**
 */
export function _resetCampaignRouteSingletons(): void {
    cachedCampaignService = null;
    cachedScheduleService = null;
    sharedDelivery = undefined;
    sharedPort = undefined;
}
