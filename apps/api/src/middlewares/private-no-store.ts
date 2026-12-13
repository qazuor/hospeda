/** @module middlewares/private-no-store */
import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../types';

/**
 * Marks every response of the router it wraps as `Cache-Control: private, no-store`.
 *
 * For reads bound to a bearer token in the URL (guest conversation threads, email
 * verification): an intermediary or the API response cache must never keep a copy,
 * or the answer would outlive the token's revocation or expiry (HOS-2779).
 */
export function privateNoStoreMiddleware(): MiddlewareHandler<AppBindings> {
    return async (c, next) => {
        await next();
        c.header('Cache-Control', 'private, no-store');
    };
}
