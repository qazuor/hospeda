/**
 * Authentication middleware using Better Auth.
 *
 * Resolves cookie-based sessions from request headers and sets
 * session/user data on the Hono context. Non-blocking: unauthenticated
 * requests pass through and become guest actors downstream.
 *
 * @module auth-middleware
 */

import { AUTH_SURFACE_HEADER, type AuthSurface } from '@repo/config';
import { RoleEnum } from '@repo/schemas';
import type { Context, Next } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { isOriginRefusedForAdmin, resolveAdminOrigin } from '../lib/admin-origin-guard';
import { isUserAccessRefused } from '../lib/auth-deleted-user-guard';
import { getAuthForSurface } from '../lib/auth-instance';
import { resolveAuthSurface } from '../lib/auth-surface';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { clearStaySessionCookies, isGetSessionPath, resolveActAsSession } from './act-as-session';

/**
 * Check if mock authentication is allowed.
 * @internal TEST-ONLY .. Never enable in production or staging!
 *
 * Mock authentication is ONLY allowed when ALL conditions are met:
 * - NODE_ENV === 'test'
 * - DISABLE_AUTH === 'true' (explicit opt-in)
 * - CI !== 'true' (never in CI pipelines with real tokens)
 *
 * @returns Whether mock authentication is allowed
 */
const isMockAuthAllowed = (): boolean => {
    return env.NODE_ENV === 'test' && env.HOSPEDA_DISABLE_AUTH === true && env.CI !== 'true';
};

/**
 * Mock user ID for test environment.
 * Uses a valid UUID v4 format to match the database schema.
 */
const MOCK_USER_ID = '00000000-0000-4000-8000-000000000099';

/**
 * Token patterns that should be treated as invalid in mock mode.
 * These mirror the patterns that real authentication would reject.
 */
const MOCK_INVALID_TOKENS = new Set([
    'Bearer invalid_token_here',
    'Bearer expired_token_here',
    'Bearer malformed',
    'Bearer ',
    'Bearer invalid_token_but_valid_format',
    'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjE1MTYyMzkwMjJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
]);

/**
 * Reads the surface a resolved session was minted by. A session without the
 * field (a cookie-cache payload signed before HOS-2766) is a web one: that is
 * the column default and what every pre-existing session is.
 */
const sessionSurfaceOf = (session: object): AuthSurface => {
    const surface: unknown = (session as { readonly surface?: unknown }).surface;
    return surface === 'admin' ? 'admin' : 'web';
};

/**
 * Creates Better Auth session resolution middleware.
 *
 * Resolves the session from request cookies/headers via Better Auth's
 * `getSession` API and sets `session` and `user` on the Hono context.
 *
 * HOS-2766: each app has its own Better Auth instance. `resolveAuthSurface`
 * picks which one answers (the admin route tree and the
 * `x-hospeda-surface: admin` header read the admin session; everything else
 * the web one), and the choice is stored as `authSurface`. A session whose
 * own `surface` is not the chosen one continues as a guest, like a deleted
 * account.
 * Non-blocking: unauthenticated requests pass through without error
 * and will be assigned a guest actor by the downstream actor middleware.
 *
 * In test mode with `DISABLE_AUTH=true`, returns mock session data
 * when a valid authorization header is present.
 *
 * @returns Middleware handler for session resolution
 */
export const authMiddleware = () => {
    /**
     * @internal TEST-ONLY: Mock authentication for local testing.
     * This mock is ONLY active when isMockAuthAllowed() returns true.
     *
     * @warning NEVER set DISABLE_AUTH=true in production or staging!
     */
    if (isMockAuthAllowed()) {
        return async (c: Context, next: Next) => {
            const authHeader = c.req.header('authorization');

            const hasValidToken =
                authHeader?.startsWith('Bearer ') && !MOCK_INVALID_TOKENS.has(authHeader);

            if (hasValidToken) {
                const now = new Date();
                c.set('user', {
                    id: MOCK_USER_ID,
                    name: 'Test User',
                    email: 'test@example.com',
                    emailVerified: true,
                    image: null,
                    createdAt: now,
                    updatedAt: now,
                    banned: false,
                    banReason: null,
                    banExpires: null
                });
                // HOS-296: the fabricated user exists in no database, so its
                // hats have to be fabricated too — `actorMiddleware` would
                // otherwise query `user_role` for an id that is not there.
                // Read the note on `AppBindings.Variables.mockUserRoles`.
                c.set('mockUserRoles', [RoleEnum.USER]);
                c.set('session', {
                    id: 'test-session-id',
                    userId: MOCK_USER_ID,
                    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                    token: 'test-session-token',
                    createdAt: now,
                    updatedAt: now,
                    ipAddress: null,
                    userAgent: null
                });
            }

            await next();
        };
    }

    return async (c: Context, next: Next) => {
        const surface = resolveAuthSurface({
            path: c.req.path,
            surfaceHeader: c.req.header(AUTH_SURFACE_HEADER)
        });
        c.set('authSurface', surface);

        // HOS-2766 I-2: the admin cookie rides on the apex domain, so a page on
        // the web origin can make the browser attach it. A request that would
        // use the admin session and names any other origin continues as a guest.
        if (surface === 'admin') {
            const originHeader = c.req.header('origin');
            if (
                isOriginRefusedForAdmin({
                    originHeader,
                    adminOrigin: resolveAdminOrigin({ adminUrl: env.HOSPEDA_ADMIN_URL })
                })
            ) {
                apiLogger.warn(
                    { path: c.req.path, origin: originHeader },
                    'Admin session ignored: request Origin is not the admin origin'
                );
                await next();
                return;
            }
        }

        try {
            const auth = getAuthForSurface({ surface });
            const sessionData = await auth.api.getSession({
                headers: c.req.raw.headers
            });

            if (sessionData) {
                // HOS-2766 §6.5: defense in depth for a shared-secret
                // misconfiguration, where one instance could resolve the other
                // app's row. Never let it act on the wrong surface.
                if (sessionSurfaceOf(sessionData.session) !== surface) {
                    await next();
                    return;
                }

                // HOS-354: a session an operator holds in this account is worth only what
                // its record says right now. When it is over the request is a guest's.
                const verdict =
                    surface === 'web'
                        ? await resolveActAsSession({ session: sessionData.session })
                        : ({ kind: 'OWN' } as const);
                if (verdict.kind === 'OVER' || verdict.kind === 'UNREADABLE') {
                    if (isGetSessionPath(c.req.path)) {
                        // Better Auth would answer from its cookie cache. Its client reads
                        // a bare `null`: `c.json` would wrap it in the API envelope.
                        c.res = c.body('null', verdict.kind === 'OVER' ? 200 : 503, {
                            'content-type': 'application/json'
                        });
                    } else {
                        await next();
                    }
                    if (verdict.kind === 'OVER') await clearStaySessionCookies({ c });
                    return;
                }

                // H-163: a soft-deleted account keeps every session it ever
                // minted. `BaseModel.softDelete` writes `users.deleted_at` and
                // nothing else, and the `onDelete: 'cascade'` on `session` only
                // fires for a physical DELETE — so Better Auth happily resolves
                // a session whose owner was deleted days ago.
                //
                // Checked HERE rather than against the session user object
                // because `session.cookieCache` can rebuild that object from a
                // signed cookie for up to five minutes, which would let a
                // just-deleted account keep working for the length of the TTL.
                //
                // A deleted account is left to fall through as a guest, which is
                // the exact state a normal logout produces: /auth/me answers
                // GUEST and protected routes answer 401.
                //
                // HOS-2766 §6.10: the same read also refuses an account under an
                // active ban. A ban revokes the session rows, but the cookie
                // cache can rebuild the session for five more minutes.
                if (await isUserAccessRefused({ userId: sessionData.user.id })) {
                    await next();
                    return;
                }

                c.set('session', sessionData.session);
                c.set('user', sessionData.user);
                if (verdict.kind === 'ACTIVE') c.set('actAs', verdict.actAs);
            }
        } catch {
            // Non-blocking: session resolution failure results in guest access.
            // The actor middleware will create a guest actor when no user is set.
            //
            // This deliberately also covers a failed deletion check: an outage
            // must never be an open door, so an unevaluable gate refuses the
            // session rather than assuming the account is live.
        }

        await next();
    };
};

/**
 * Middleware to require authentication.
 * Returns 401 if user is not authenticated (no session resolved).
 *
 * @example
 * ```typescript
 * import { requireAuth } from './middlewares/auth';
 *
 * app.use('/protected/*', requireAuth);
 * ```
 */
export const requireAuth = async (c: Context, next: Next) => {
    const user = c.get('user');

    if (!user) {
        throw new HTTPException(401, {
            message: 'Authentication required'
        });
    }

    await next();
};
