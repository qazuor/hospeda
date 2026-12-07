/**
 * Guards shared by the three listing WhatsApp reads (HOS-2709):
 * `GET /api/v1/protected/{accommodations|venues|experiences}/:id/whatsapp`.
 *
 * - {@link whatsappReadNoStore}: EVERY answer on those paths is `private, no-store`,
 *   including the ones produced before the route runs (401 from auth, 403 from a
 *   gate, 429 from a rate limiter). It is mounted at the top of the app so it wraps
 *   the global middleware chain.
 * - {@link createWhatsappReadRateLimits}: ONE budget shared by the three endpoints,
 *   independent of the listing id. The per-route limiter keys by full path, so a
 *   script walking listing ids would get a fresh bucket per listing; here the key is
 *   the user, and separately the IP, whatever the listing. The two are independent:
 *   a shared IP does not exhaust a user's budget and the other way round.
 *
 * @module middlewares/whatsapp-read-guards
 */

import type { Context, MiddlewareHandler, Next } from 'hono';
import { isGuestActor } from '../utils/actor';
import { createKeyedRateLimitMiddleware, getClientIp } from './rate-limit';

/** Window of both budgets. */
export const WHATSAPP_READ_WINDOW_MS = 60_000;
/** Reads one signed-in user may make per window, across every listing and vertical. */
export const WHATSAPP_READ_USER_MAX = 30;
/** Reads one client IP may make per window, across every listing, vertical and user. */
export const WHATSAPP_READ_IP_MAX = 60;

const WHATSAPP_READ_PATH =
    /^\/api\/v1\/protected\/(?:accommodations|venues|experiences)\/[^/]+\/whatsapp$/;

/**
 * Marks every response of a WhatsApp read as `private, no-store`.
 *
 * @returns Hono middleware; a no-op for any other request.
 */
export function whatsappReadNoStore(): MiddlewareHandler {
    return async (c: Context, next: Next) => {
        // The app's non-strict router already normalizes c.req.path and dispatches HEAD as GET.
        const matches =
            (c.req.method === 'GET' || c.req.method === 'HEAD') &&
            WHATSAPP_READ_PATH.test(c.req.path);
        await next();
        if (matches) c.header('Cache-Control', 'private, no-store');
    };
}

/**
 * The shared budgets, as route-level middlewares: per user, then per IP.
 *
 * @returns Two middlewares to register on each of the three routes.
 */
export function createWhatsappReadRateLimits(): readonly [MiddlewareHandler, MiddlewareHandler] {
    const perUser = createKeyedRateLimitMiddleware({
        requests: WHATSAPP_READ_USER_MAX,
        windowMs: WHATSAPP_READ_WINDOW_MS,
        keyPrefix: 'whatsapp-read:user',
        keyExtractor: (c) => {
            // Read the context directly: a request that never got an actor is a guest.
            const actor = c.get('actor');
            return !actor || isGuestActor(actor) ? null : actor.id;
        }
    });
    const perIp = createKeyedRateLimitMiddleware({
        requests: WHATSAPP_READ_IP_MAX,
        windowMs: WHATSAPP_READ_WINDOW_MS,
        keyPrefix: 'whatsapp-read:ip',
        keyExtractor: (c) => getClientIp({ c })
    });
    return [perUser, perIp] as const;
}
