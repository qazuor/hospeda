/**
 * @route GET  /api/v1/public/venue-notifications/rearm?token=&locale=
 * @route POST /api/v1/public/venue-notifications/rearm  (body `{ token }`)
 *
 * «Avisame para la próxima fecha» (HOS-2267 OQ-6, owner decision of 20/12/2026): the button of
 * the suspension mail of a weekly event. The signed token IS the credential, so no session is
 * needed, and it dies at the start of the event's next date.
 *
 * Same two-step shape as the unsubscribe link (HOS-2617): the GET NEVER writes, because mail
 * scanners and link previewers prefetch the links of an email. It only 302-redirects to the web
 * confirmation page `/{locale}/avisos/reactivar/?token=`, which POSTs once the person clicks.
 * The POST re-arms the subscription for the next date, idempotently.
 *
 * @module routes/venue-notification/public-rearm
 */
import { ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { createPerRouteRateLimitMiddleware } from '../../middlewares/rate-limit';
import { createRouter } from '../../utils/create-app';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { createErrorResponse } from '../../utils/response-helpers';
import { applyVenueEventRearm } from '../../utils/venue-notifications/rearm';
import { verifyVenueEventRearmToken } from '../../utils/venue-notifications/unsubscribe-token';

const SUPPORTED_LOCALES = new Set(['es', 'en', 'pt']);

/** 20 per minute per client, the bucket of the unsubscribe routes. */
const rearmRateLimiter = createPerRouteRateLimitMiddleware({ requests: 20, windowMs: 60_000 });

/** Upper bound for a token. Real tokens are well under 300 characters. */
const MAX_TOKEN_LENGTH = 1024;

function resolveLocale(c: Context): string {
    const raw = (c.req.query('locale') ?? '').trim().toLowerCase();
    return SUPPORTED_LOCALES.has(raw) ? raw : 'es';
}

function buildConfirmationPageUrl({ locale, token }: { locale: string; token: string }): string {
    const base = (env.HOSPEDA_SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${base}/${locale}/avisos/reactivar/${query}`;
}

/**
 * GET handler. It NEVER re-arms (HOS-2617 pattern): it redirects to the web confirmation page,
 * which POSTs when the person clicks. Exported for tests.
 */
export async function venueEventRearmHandler(c: Context): Promise<Response> {
    const token = (c.req.query('token') ?? '').trim();
    return c.redirect(buildConfirmationPageUrl({ locale: resolveLocale(c), token }), 302);
}

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * POST handler: verify the token and its expiry, re-arm the subscription. Answers
 * `{ success: true, data: { status, remindForDate } }` (`rearmed` or `already_rearmed`) or the
 * standard error envelope: 400 without a token, 401 for a bad token, 410 for an expired one,
 * 404 when the subscription or its event is gone or has no upcoming date, 500 on a failed
 * write. Exported for tests.
 */
export async function venueEventRearmPostHandler(c: Context): Promise<Response> {
    let token = '';
    try {
        const body = (await c.req.json()) as { token?: unknown } | null;
        token = readString(body?.token);
    } catch {
        // An unreadable body counts as an absent token.
    }
    if (!token || token.length > MAX_TOKEN_LENGTH) {
        return createErrorResponse(
            {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'A valid re-arm token is required',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            400
        );
    }
    const verified = verifyVenueEventRearmToken({ token });
    if (!verified.ok) {
        apiLogger.info({ reason: verified.reason }, 'Venue event re-arm: bad token');
        if (verified.reason === 'expired') {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.GONE,
                    message: 'This link has expired',
                    reason: 'VENUE_NOTICE_TOKEN_EXPIRED'
                },
                c,
                410
            );
        }
        return createErrorResponse(
            {
                code: ServiceErrorCode.UNAUTHORIZED,
                message: 'Re-arm failed',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            401
        );
    }
    try {
        const outcome = await applyVenueEventRearm({ subscriptionId: verified.id });
        apiLogger.info({ status: outcome.status }, 'Venue event re-arm');
        if (outcome.status === 'unavailable') {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: 'There is no upcoming date to notify about',
                    reason: 'VENUE_EVENT_REARM_UNAVAILABLE'
                },
                c,
                404
            );
        }
        return c.json({
            success: true,
            data: { status: outcome.status, remindForDate: outcome.remindForDate },
            metadata: {
                timestamp: new Date().toISOString(),
                requestId: c.get('requestId') || 'unknown'
            }
        });
    } catch (err) {
        apiLogger.error(
            { error: err instanceof Error ? err.message : String(err) },
            'Venue event re-arm: write failed'
        );
        return createErrorResponse(
            { code: ServiceErrorCode.INTERNAL_ERROR, message: 'Unexpected error' },
            c,
            500
        );
    }
}

/** Public router of the re-arm link, mounted with the unsubscribe one under `/api/v1/public/venue-notifications`. */
export const publicVenueRearmRoutes = createRouter()
    .get('/rearm', rearmRateLimiter, venueEventRearmHandler)
    .post('/rearm', rearmRateLimiter, venueEventRearmPostHandler);
