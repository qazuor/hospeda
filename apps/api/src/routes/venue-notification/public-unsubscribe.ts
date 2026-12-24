/**
 * @route GET  /api/v1/public/venue-notifications/unsubscribe?token=&locale=
 * @route POST /api/v1/public/venue-notifications/unsubscribe  (body `{ token }`)
 *
 * Unsubscribe of the venue notices (HOS-2267 6.5, reused by HOS-2268 and
 * HOS-2269). The HMAC token IS the credential, so no session is needed.
 *
 * Same two-step shape as the newsletter (HOS-2617): the GET NEVER writes, since
 * mail scanners and link previewers prefetch the links of an email. It only
 * 302-redirects to the web confirmation page `/{locale}/avisos/baja/?token=`,
 * which POSTs once the person clicks. The POST soft-deletes the subscription
 * ("Avisame") or the venue follow the token names, idempotently, and answers
 * JSON. The final state page is `/{locale}/avisos/baja-confirmada/`.
 *
 * @module routes/venue-notification/public-unsubscribe
 */
import { ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { createPerRouteRateLimitMiddleware } from '../../middlewares/rate-limit';
import { createRouter } from '../../utils/create-app';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { createErrorResponse } from '../../utils/response-helpers';
import {
    applyVenueNotificationUnsubscribe,
    readVenueNotificationSubject
} from '../../utils/venue-notifications/unsubscribe';
import { verifyVenueNotificationToken } from '../../utils/venue-notifications/unsubscribe-token';

const SUPPORTED_LOCALES = new Set(['es', 'en', 'pt']);

/** 20 per minute per client, the bucket of the newsletter unsubscribe. */
const unsubscribeRateLimiter = createPerRouteRateLimitMiddleware({
    requests: 20,
    windowMs: 60_000
});

function resolveLocale(c: Context): string {
    const raw = (c.req.query('locale') ?? '').trim().toLowerCase();
    return SUPPORTED_LOCALES.has(raw) ? raw : 'es';
}

/** Upper bound for a token. Real tokens are well under 300 characters. */
const MAX_TOKEN_LENGTH = 1024;

function buildConfirmationPageUrl({ locale, token }: { locale: string; token: string }): string {
    const base = (env.HOSPEDA_SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${base}/${locale}/avisos/baja/${query}`;
}

/**
 * GET handler. It NEVER unsubscribes (HOS-2617 pattern): it redirects to the web
 * confirmation page, which validates the token when the person clicks. Kept so
 * the link of every mail already sent keeps working. Exported for tests.
 */
export async function venueNotificationUnsubscribeHandler(c: Context): Promise<Response> {
    const token = (c.req.query('token') ?? '').trim();
    return c.redirect(buildConfirmationPageUrl({ locale: resolveLocale(c), token }), 302);
}

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * POST handler: verify the token, close the row. Answers
 * `{ success: true, data: { status } }` (`unsubscribed` or `already_unsubscribed`)
 * or the standard error envelope: 400 without a token, 401 for a bad token,
 * 500 when the write fails. Exported for tests.
 */
export async function venueNotificationUnsubscribePostHandler(c: Context): Promise<Response> {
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
                message: 'A valid unsubscribe token is required',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            400
        );
    }
    const verified = verifyVenueNotificationToken({ token });
    if (!verified.ok) {
        apiLogger.info({ reason: verified.reason }, 'Venue notification unsubscribe: bad token');
        return createErrorResponse(
            {
                code: ServiceErrorCode.UNAUTHORIZED,
                message: 'Unsubscribe failed',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            401
        );
    }
    try {
        const outcome = await applyVenueNotificationUnsubscribe({
            id: verified.id,
            kind: verified.kind
        });
        // The title is decoration for the confirmation page: a failed read must never turn a
        // completed unsubscribe into an error, so it degrades to "no title" (HOS-3196).
        const subject = await readVenueNotificationSubject({
            id: verified.id,
            kind: verified.kind
        }).catch((err: unknown) => {
            apiLogger.warn(
                { error: err instanceof Error ? err.message : String(err), kind: verified.kind },
                'Venue notification unsubscribe: subject read failed, answering without a title'
            );
            return { kind: verified.kind, eventTitle: null };
        });
        apiLogger.info({ kind: verified.kind, outcome }, 'Venue notification unsubscribe');
        return c.json({
            success: true,
            data: { status: outcome, kind: subject.kind, eventTitle: subject.eventTitle },
            metadata: {
                timestamp: new Date().toISOString(),
                requestId: c.get('requestId') || 'unknown'
            }
        });
    } catch (err) {
        apiLogger.error(
            { error: err instanceof Error ? err.message : String(err), kind: verified.kind },
            'Venue notification unsubscribe: write failed'
        );
        return createErrorResponse(
            { code: ServiceErrorCode.INTERNAL_ERROR, message: 'Unexpected error' },
            c,
            500
        );
    }
}

/**
 * POST preview handler (HOS-3196): what the token would unsubscribe, without changing anything.
 * The confirmation page uses it to talk about the event of a reminder instead of a generic
 * notice. Same token rules as the unsubscribe: 400 without a token, 401 for a bad one.
 * Exported for tests.
 */
export async function venueNotificationPreviewPostHandler(c: Context): Promise<Response> {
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
                message: 'A valid unsubscribe token is required',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            400
        );
    }
    const verified = verifyVenueNotificationToken({ token });
    if (!verified.ok) {
        return createErrorResponse(
            {
                code: ServiceErrorCode.UNAUTHORIZED,
                message: 'Unsubscribe failed',
                reason: 'VENUE_NOTICE_TOKEN_INVALID'
            },
            c,
            401
        );
    }
    try {
        const subject = await readVenueNotificationSubject({
            id: verified.id,
            kind: verified.kind
        });
        return c.json({
            success: true,
            data: { kind: subject.kind, eventTitle: subject.eventTitle },
            metadata: {
                timestamp: new Date().toISOString(),
                requestId: c.get('requestId') || 'unknown'
            }
        });
    } catch (err) {
        apiLogger.error(
            { error: err instanceof Error ? err.message : String(err), kind: verified.kind },
            'Venue notification preview: read failed'
        );
        return createErrorResponse(
            { code: ServiceErrorCode.INTERNAL_ERROR, message: 'Unexpected error' },
            c,
            500
        );
    }
}

/** Public router, mounted at `/api/v1/public/venue-notifications`. */
export const publicVenueNotificationRoutes = createRouter()
    .get('/unsubscribe', unsubscribeRateLimiter, venueNotificationUnsubscribeHandler)
    .post('/unsubscribe', unsubscribeRateLimiter, venueNotificationUnsubscribePostHandler)
    .post('/unsubscribe/preview', unsubscribeRateLimiter, venueNotificationPreviewPostHandler);
