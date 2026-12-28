/**
 * @file webhooks/brevo.ts
 *
 * Brevo webhook receiver (SPEC-101 T-101-32, auth revisited in SPEC-115).
 *
 *   POST /api/v1/public/webhooks/brevo/:token
 *
 * Public route gated by a static shared token in the URL path, matched against
 * `HOSPEDA_BREVO_WEBHOOK_SECRET` via `timingSafeEqual` (Brevo sends no auth
 * header and its dashboard cannot configure one, so the secret lives in the
 * webhook URL; `timingSafeEqual` defeats short-circuit comparison attacks).
 *
 * Body: a single event or an array; normalised to an array. `FORWARDED_EVENTS`
 * go to `NewsletterTrackingService.processBrevoWebhookEvent`; anything else on
 * `event` that is not a delivery notice is silently skipped.
 *
 * Per-event side writes, in order:
 * - Hard bounces (HOS-1627, AC:U2:12): also the idempotent `bounced` row of the
 *   address in `notification_log` (outbox suppression). Failed write → 503 so
 *   Brevo redelivers; invalid fields → logged and skipped (a poison event must
 *   never be redelivered forever).
 * - Direct emails (HOS-2685, AC-9): the matching `direct_email_recipient` row
 *   by message id (`brevo-direct-email.ts`). Failed write → 503.
 * - Delivery notices (HOS-3775): one `mail_delivery_event` row per notice
 *   (`brevo-transactional-delivery.ts`), only when the direct email reader said
 *   the message id is not one of its recipients. Failed write → 503.
 * - Newsletter tracking, then (only on a 200) the collected Umami opens.
 *
 * Opens (HOS-2583): `unique_opened` (first open) is reported to Umami as
 * `email-open` and written as `opened_at`; a re-open (`opened`) only feeds the
 * tracking service, which no-ops when `opened_at` is set. Transactional opens
 * are attributed through the `template:<catalog key>` tag Brevo echoes back.
 *
 * Logging policy: a signature mismatch is a WARN (misconfiguration or probe);
 * per-event processing errors are warns and the batch still answers 200 so
 * Brevo does not retry it forever.
 *
 * Security trade-off: the secret lives in the URL. The API's own sinks (access
 * log, request context, error logs, metrics, Sentry) redact it through
 * `utils/redact-secret-path.ts` (HOS-2754), where this route is registered; a
 * new route with a secret in its path must be registered there too. Upstream
 * proxy logs (Cloudflare, Traefik) still record it. Rotate the secret
 * periodically — and ALWAYS after any suspected leak — by generating a
 * new value (`openssl rand -hex 32`), updating
 * `HOSPEDA_BREVO_WEBHOOK_SECRET` in Coolify, and updating the webhook URL
 * in the Brevo dashboard for every environment.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
    findEmailCatalogEntry,
    parseEmailTemplateTag,
    recordProviderHardBounce
} from '@repo/notifications';
import { ServiceErrorCode } from '@repo/schemas';
import { NewsletterTrackingService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { captureEmailOpen, type EmailOpenInput } from '../../lib/email-open-analytics';
import { createPerRouteRateLimitMiddleware } from '../../middlewares/rate-limit';
import { bouncedAddressLog } from '../../services/email-outbox/bounced-address-log';
import { createRouter } from '../../utils/create-app';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { recordDirectEmailEvent } from './brevo-direct-email';
import {
    ACCEPTED_NOTICE_EVENTS,
    parseNoticeTime,
    recordTransactionalDelivery
} from './brevo-transactional-delivery';

// ---------------------------------------------------------------------------
// Singleton — lazily constructed so the API can boot without a webhook secret
// ---------------------------------------------------------------------------

let cachedTrackingService: NewsletterTrackingService | null = null;

function getTrackingService(): NewsletterTrackingService {
    if (!cachedTrackingService) {
        cachedTrackingService = new NewsletterTrackingService({ logger: apiLogger });
    }
    return cachedTrackingService;
}

/** Test seam — drops the cached singleton between unit tests. */
export function _resetBrevoWebhookCache(): void {
    cachedTrackingService = null;
}

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

/**
 * Constant-time comparison of the request-supplied token against the
 * configured webhook secret. Uses `timingSafeEqual` over a fixed-length
 * digest of each side so the function never short-circuits on length
 * mismatch either (also a side-channel).
 *
 * @returns true when the token matches.
 */
function verifyWebhookToken(input: { token: string; secret: string }): boolean {
    if (!input.secret) return false;
    if (!input.token) return false;
    const a = createHmac('sha256', '__brevo_token__').update(input.token).digest();
    const b = createHmac('sha256', '__brevo_token__').update(input.secret).digest();
    if (a.length !== b.length) return false;
    try {
        return timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Brevo event normalisation
// ---------------------------------------------------------------------------

/**
 * The set of Brevo events we forward to the tracking service. Brevo's
 * full event vocabulary is wider (request, proxy_open, ...) — anything
 * outside this whitelist is a no-op.
 */
const FORWARDED_EVENTS = new Set([
    'delivered',
    'hard_bounce',
    'soft_bounce',
    'spam',
    'complained',
    'unsubscribed',
    'invalid_email',
    'opened',
    'unique_opened',
    'click'
]);

interface RawBrevoEvent {
    readonly event?: string;
    readonly email?: string;
    /** Brevo serialises message-id with the dash (NOT camelCase). */
    readonly 'message-id'?: string;
    readonly messageId?: string;
    readonly date?: string;
    readonly ts?: number;
    readonly ts_event?: number;
    /** Bounce reason (transactional `hard_bounce` / `soft_bounce` events). */
    readonly reason?: string;
    /**
     * Tags of the send, echoed by Brevo on every transactional event (an array of strings).
     * Typed `unknown`: the body is an unchecked cast, so the reader validates it.
     */
    readonly tags?: unknown;
}

/** `notification_log.recipient` is `varchar(255)`. */
const RECIPIENT_MAX_LENGTH = 255;
/** Upper bound for a Brevo `message-id`; real ones are well under 100 chars. */
const MESSAGE_ID_MAX_LENGTH = 512;
/** The bounce reason is free text from the provider; it is kept, truncated. */
const REASON_MAX_LENGTH = 1000;

/**
 * The fields of a `hard_bounce` event that the suppression write uses. The
 * body arrives as an unchecked cast, so these are validated before they reach
 * the database: an event that fails here is a poison event, logged and
 * skipped, never a 503 that would make Brevo redeliver it forever.
 */
const HardBounceFieldsSchema = z.object({
    email: z.email().max(RECIPIENT_MAX_LENGTH),
    messageId: z.string().trim().min(1).max(MESSAGE_ID_MAX_LENGTH).optional(),
    reason: z
        .unknown()
        .transform((value) =>
            typeof value === 'string' ? value.slice(0, REASON_MAX_LENGTH) : null
        )
});

/** Outcome of {@link recordHardBounce}. */
type HardBounceOutcome = 'recorded' | 'invalid' | 'write_failed';

/**
 * Turns a `hard_bounce` event into the idempotent `bounced` row of the address
 * in `notification_log` (HOS-1627, AC:U2:12), so the email outbox suppresses
 * every later mail to it. Brevo's transactional webhook sends
 * `{ event: 'hard_bounce', email, 'message-id', reason, ... }`; the marketing
 * one carries no `message-id`, and the key then falls back to the address.
 *
 * @returns `recorded` when the bounce is in the log (now or by an earlier
 *   delivery of the same event); `invalid` when its fields fail validation
 *   (the caller skips the event); `write_failed` when the write threw (the
 *   caller answers 503 so Brevo redelivers).
 */
async function recordHardBounce(input: {
    readonly email: string;
    readonly messageId: unknown;
    readonly raw: RawBrevoEvent;
}): Promise<HardBounceOutcome> {
    const fields = HardBounceFieldsSchema.safeParse({
        email: input.email,
        messageId: input.messageId ?? undefined,
        reason: input.raw.reason
    });
    if (!fields.success) {
        apiLogger.warn(
            { issues: fields.error.issues.map((issue) => issue.path.join('.')) },
            'Brevo webhook: invalid hard_bounce event, skipped'
        );
        return 'invalid';
    }
    try {
        const { inserted } = await recordProviderHardBounce({
            log: bouncedAddressLog,
            provider: 'brevo',
            recipient: fields.data.email,
            messageId: fields.data.messageId ?? null,
            reason: fields.data.reason,
            at: parseEventDate(input.raw)
        });
        apiLogger.info(
            { inserted, hasMessageId: Boolean(fields.data.messageId) },
            'Brevo webhook: hard bounce recorded in notification_log'
        );
        return 'recorded';
    } catch (err) {
        apiLogger.error(
            { error: err instanceof Error ? err.message : String(err) },
            'Brevo webhook: failed to record hard bounce, asking Brevo to redeliver'
        );
        return 'write_failed';
    }
}

/**
 * Resolves what a `unique_opened` event (the first open) reports to Umami as `email-open` (HOS-2583).
 *
 * A newsletter delivery is recognised by the tracking service (it matched the message id
 * to a delivery row), which also names the campaign. Anything else is a transactional
 * mail, attributed through the `template:<catalog key>` tag the Brevo transport adds to
 * every send. A missing tag, or a key that is not in the email catalog, is logged and
 * skipped: it never fails the batch, and an unknown key never becomes an Umami value.
 *
 * Never throws. The caller emits the result only once the whole batch is going to answer 200,
 * so a 503 (Brevo redelivers the batch) never double counts.
 */
function resolveEmailOpen(input: {
    readonly raw: RawBrevoEvent;
    readonly messageId: unknown;
    readonly campaignSlug: string | undefined;
    readonly at: Date;
}): EmailOpenInput | null {
    const { raw, campaignSlug, at } = input;
    try {
        if (campaignSlug) {
            return { kind: 'newsletter', campaignSlug, at };
        }
        const templateKey = parseEmailTemplateTag({ tags: raw.tags });
        if (!templateKey) {
            apiLogger.warn(
                { hasMessageId: Boolean(input.messageId) },
                'Brevo webhook: unique_opened event has no template tag, not reported to analytics'
            );
            return null;
        }
        if (!findEmailCatalogEntry({ key: templateKey })) {
            apiLogger.warn(
                { templateKey },
                'Brevo webhook: unique_opened event names a template that is not in the email catalog, not reported to analytics'
            );
            return null;
        }
        return { kind: 'transactional', templateKey, at };
    } catch (err) {
        apiLogger.warn(
            { error: err instanceof Error ? err.message : String(err) },
            'Brevo webhook: failed to resolve an email open for analytics'
        );
        return null;
    }
}

/** Emits the collected opens. Never throws: one failing capture must not stop the rest. */
function emitEmailOpens(opens: readonly EmailOpenInput[]): void {
    for (const open of opens) {
        try {
            captureEmailOpen(open);
        } catch (err) {
            apiLogger.warn(
                { error: err instanceof Error ? err.message : String(err) },
                'Brevo webhook: failed to report an email open to analytics'
            );
        }
    }
}

/**
 * Best-effort timestamp parse. Brevo sends either `date` (ISO string),
 * `ts_event` (unix seconds) or `ts` (unix seconds, older payload shape). The
 * parsing lives in `brevo-transactional-delivery.ts`; here a missing time still
 * falls back to now, because every consumer of this wrapper tolerates it.
 */
const parseEventDate = (raw: RawBrevoEvent): Date => parseNoticeTime(raw) ?? new Date();

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

async function brevoWebhookHandler(c: Context): Promise<Response> {
    const expectedSecret = env.HOSPEDA_BREVO_WEBHOOK_SECRET;
    if (!expectedSecret) {
        // The endpoint is mounted but ops hasn't set the secret — refuse
        // everything as a precaution.
        apiLogger.warn(
            { reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' },
            'Brevo webhook: HOSPEDA_BREVO_WEBHOOK_SECRET unset, rejecting'
        );
        return c.json({ error: 'invalid_signature' }, 401);
    }

    const pathToken = c.req.param('token');
    if (!verifyWebhookToken({ token: pathToken ?? '', secret: expectedSecret })) {
        apiLogger.warn(
            {
                hasToken: Boolean(pathToken),
                ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? null
            },
            'Brevo webhook: signature mismatch'
        );
        return c.json({ error: 'invalid_signature' }, 401);
    }

    // Body parsing — Brevo posts either a single event OR an array.
    let payload: RawBrevoEvent | RawBrevoEvent[];
    try {
        payload = (await c.req.json()) as RawBrevoEvent | RawBrevoEvent[];
    } catch (err) {
        apiLogger.warn(
            { error: err instanceof Error ? err.message : String(err) },
            'Brevo webhook: malformed JSON body'
        );
        return c.json({ error: 'invalid_payload' }, 400);
    }

    const events: RawBrevoEvent[] = Array.isArray(payload) ? payload : [payload];
    const tracking = getTrackingService();

    let processed = 0;
    let skipped = 0;
    const pendingOpens: EmailOpenInput[] = [];

    for (const raw of events) {
        if (!raw || typeof raw !== 'object') {
            skipped += 1;
            continue;
        }
        const eventType = typeof raw.event === 'string' ? raw.event.trim() : '';
        // HOS-3775: `blocked`, `deferred` and `error` are accepted here for the
        // delivery record but are NOT forwarded — the tracking service's `event`
        // is a closed union and does not know them.
        if (!FORWARDED_EVENTS.has(eventType) && !ACCEPTED_NOTICE_EVENTS.has(eventType)) {
            skipped += 1;
            continue;
        }
        const email = typeof raw.email === 'string' ? raw.email.trim() : '';
        if (!email) {
            skipped += 1;
            continue;
        }

        const messageId = raw.messageId ?? raw['message-id'];

        // AC:U2:12 — the suppression record goes first and on its own: the
        // newsletter tracking below only knows newsletter mail, and a bounce
        // of any mail must suppress the address.
        // - An invalid hard_bounce (bad email, oversized message-id) is a
        //   poison event: logged and skipped, newsletter forwarding included,
        //   so Brevo never redelivers it forever.
        // - A failed write answers 503 at once, without forwarding THIS event
        //   to the newsletter tracker; Brevo then redelivers the whole batch.
        //   Events earlier in the batch were already processed and are
        //   processed again on redelivery — the bounce write is idempotent
        //   and the tracker's writes land on the same terminal state.
        if (eventType === 'hard_bounce') {
            const outcome = await recordHardBounce({ email, messageId, raw });
            if (outcome === 'invalid') {
                skipped += 1;
                continue;
            }
            if (outcome === 'write_failed') {
                return c.json({ error: 'service_unavailable' }, 503);
            }
        }

        // HOS-2685: admin direct emails are matched by message id; a failed write answers 503.
        const directOutcome = await recordDirectEmailEvent({
            eventType,
            messageId,
            at: parseEventDate(raw)
        });
        if (directOutcome === 'write_failed') {
            return c.json({ error: 'service_unavailable' }, 503);
        }

        // HOS-3775 — the delivery notice of every transactional and newsletter mail, only
        // when the direct email reader said the message id is not one of its recipients.
        if (directOutcome === 'ignored') {
            const deliveryOutcome = await recordTransactionalDelivery({
                eventType,
                email,
                messageId: typeof messageId === 'string' ? messageId : undefined,
                reason: typeof raw.reason === 'string' ? raw.reason : undefined,
                at: parseNoticeTime(raw)
            });
            if (deliveryOutcome === 'write_failed') {
                return c.json({ error: 'service_unavailable' }, 503);
            }
        }

        if (FORWARDED_EVENTS.has(eventType)) {
            try {
                const result = await tracking.processBrevoWebhookEvent({
                    // The tracking service knows one open event; a first open and a re-open
                    // both feed it (`opened_at` only takes the first, WHERE opened_at IS NULL).
                    event: (eventType === 'unique_opened' ? 'opened' : eventType) as
                        | 'delivered'
                        | 'hard_bounce'
                        | 'soft_bounce'
                        | 'spam'
                        | 'complained'
                        | 'unsubscribed'
                        | 'invalid_email'
                        | 'opened'
                        | 'click',
                    email,
                    messageId: messageId ?? undefined,
                    date: parseEventDate(raw)
                });
                if (result.error) {
                    apiLogger.warn(
                        { code: result.error.code, message: result.error.message, eventType },
                        'Brevo webhook: per-event processing returned an error'
                    );
                    skipped += 1;
                } else {
                    processed += 1;
                }
                if (eventType === 'unique_opened') {
                    const open = resolveEmailOpen({
                        raw,
                        messageId,
                        campaignSlug: result.data?.openedCampaignSlug,
                        at: parseEventDate(raw)
                    });
                    if (open) pendingOpens.push(open);
                }
            } catch (err) {
                if (
                    err instanceof ServiceError &&
                    err.code === ServiceErrorCode.SERVICE_UNAVAILABLE
                ) {
                    apiLogger.error(
                        { code: err.code, message: err.message },
                        'Brevo webhook: tracking service unavailable, aborting batch'
                    );
                    return c.json({ error: 'service_unavailable' }, 503);
                }
                apiLogger.warn(
                    {
                        error: err instanceof Error ? err.message : String(err),
                        eventType
                    },
                    'Brevo webhook: unexpected error processing event'
                );
                skipped += 1;
            }
        }
    }

    // Only a batch that answers 200 emits: a 503 above makes Brevo redeliver everything.
    emitEmailOpens(pendingOpens);
    return c.json({ ok: true, processed, skipped });
}

// ---------------------------------------------------------------------------
// Router export
// ---------------------------------------------------------------------------

const brevoRateLimiter = createPerRouteRateLimitMiddleware({
    requests: 1000,
    windowMs: 60_000
});

/** Hono router mounted at `/api/v1/public/webhooks/brevo/:token`. */
export const brevoWebhookRoutes = createRouter().post(
    '/brevo/:token',
    brevoRateLimiter,
    brevoWebhookHandler
);

// Export internals for testing
export { brevoWebhookHandler as _brevoWebhookHandler, verifyWebhookToken as _verifyWebhookToken };
