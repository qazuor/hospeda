/**
 * Must-Change-Password Gate Middleware (SPEC-239 T-041)
 *
 * Enforces a password-change requirement on ALL protected and admin routes when
 * the authenticated user has `mustChangePassword = true` in their user record.
 * Venue or experience owner accounts, and the seeded SUPER_ADMIN, are provisioned
 * with this flag set to force the person to choose a personal password before
 * using any protected feature or the admin panel.
 *
 * ## Behaviour
 * - If `mustChangePassword` is false (or missing) → pass through.
 * - If `mustChangePassword` is true → block with 403 + `PASSWORD_CHANGE_REQUIRED`.
 * - The change-password endpoint itself is EXEMPT so the user can actually fix it.
 * - In test mode (`HOSPEDA_ALLOW_MOCK_ACTOR = true`), an extra header
 *   `x-mock-must-change-password: true` overrides the flag so tests can simulate
 *   a locked account without a real DB row.
 *
 * ## Mount point
 * `routes/index.ts` mounts it on `/api/v1/protected/*` and on `/api/v1/admin/*`
 * (HOS-4427), each time before the first route of the tier, because Hono runs
 * middleware in registration order. Auth and actor resolution are global and have
 * already run. The exempt path list below must be kept in sync with the
 * change-password endpoint registration in `routes/index.ts`.
 *
 * Nothing on the admin tier is exempt. Reading the session, signing in and signing
 * out live under `/api/v1/public/auth/*` and the two Better Auth base paths, which
 * no mount of this gate covers.
 *
 * @module middlewares/must-change-password
 */

import type { AppMiddleware } from '../types';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';

/**
 * Paths that are EXEMPT from the gate, compared whole.
 * The change-password endpoint, shared by the web and the admin panel, must be in
 * this list so the user can clear the flag without triggering the very gate they
 * need to bypass.
 */
const EXEMPT_PATHS: ReadonlySet<string> = new Set(['/api/v1/protected/auth/change-password']);

/**
 * Response body returned (with a 403) when the gate blocks a request.
 * Clients should redirect to the change-password screen on this code.
 *
 * Exported so every credential path that builds an actor refuses the same
 * way: the MCP bearer middleware (`middlewares/mcp-auth.ts`, HOS-2184) never
 * passes through this gate, so it answers with this exact body itself.
 */
export const PASSWORD_CHANGE_REQUIRED_RESPONSE = {
    error: {
        code: 'PASSWORD_CHANGE_REQUIRED',
        message:
            'You must change your password before accessing this resource. ' +
            'Please use the change-password endpoint to set a new password.'
    }
} as const;

/**
 * Whether an authenticated user must change their password before using any
 * protected feature. Only an explicit `true` blocks: the column is nullable
 * and the mock-auth user omits it.
 *
 * Shared by {@link mustChangePasswordGate} (session requests) and the MCP
 * bearer middleware, so the two credential paths cannot drift apart.
 *
 * @param input - RO-RO: the user object (session user or MCP token user)
 * @returns `true` when the request must be refused with
 *   {@link PASSWORD_CHANGE_REQUIRED_RESPONSE}
 */
export function isPasswordChangeRequired(input: {
    readonly user: { readonly mustChangePassword?: unknown } | null | undefined;
}): boolean {
    return input.user?.mustChangePassword === true;
}

/**
 * Middleware factory: blocks any protected or admin route for users whose
 * `mustChangePassword` flag is true.
 *
 * The flag is read from two sources (in order):
 * 1. **Test mock header** (`x-mock-must-change-password: true`) — only when
 *    `HOSPEDA_ALLOW_MOCK_ACTOR = true` in test mode. Lets tests inject
 *    a forced-change-password state without a real DB row.
 * 2. **Better Auth session user** (`c.get('user')?.mustChangePassword`) —
 *    populated by `authMiddleware` from the Better Auth session. Requires
 *    `mustChangePassword` to be declared as an `additionalField` in
 *    `lib/auth.ts` (see the comment there).
 *
 * @returns Hono middleware handler
 */
export function mustChangePasswordGate(): AppMiddleware {
    return async (c, next) => {
        // Allow recovery paths through unconditionally
        const requestPath = c.req.path;
        if (EXEMPT_PATHS.has(requestPath)) {
            await next();
            return;
        }

        // ── Test-mode mock override ──────────────────────────────────────────
        // When ALLOW_MOCK_ACTOR is active (unit / integration tests), respect
        // the special header so tests can exercise the blocked + unblocked paths
        // without requiring a real DB user row with the flag set.
        const isMockMode =
            env.NODE_ENV === 'test' && env.HOSPEDA_ALLOW_MOCK_ACTOR === true && env.CI !== 'true';

        if (isMockMode) {
            const mockFlag = c.req.header('x-mock-must-change-password');
            if (mockFlag === 'true') {
                apiLogger.debug(
                    { path: requestPath },
                    '[must-change-password] Gate triggered via mock header'
                );
                return c.json(PASSWORD_CHANGE_REQUIRED_RESPONSE, 403);
            }
            // explicit 'false' or absent → fall through to normal flow
        }

        // HOS-354: the operator inside this account cannot change its password, and the
        // customer still meets the gate in their own session.
        if (c.get('actAs')) {
            await next();
            return;
        }

        // ── Real session user ────────────────────────────────────────────────
        // Better Auth sets `c.get('user')` in authMiddleware. The session user
        // object carries `mustChangePassword` when it is declared as an
        // `additionalField` in `lib/auth.ts`. If the user is not authenticated
        // (guest) there is no `user` object and the flag is vacuously false —
        // the auth check of the route answers a guest with 401.
        const sessionUser = c.get('user') as
            | (Record<string, unknown> & { mustChangePassword?: boolean | null })
            | undefined
            | null;

        const mustChange = isPasswordChangeRequired({ user: sessionUser });

        if (mustChange) {
            const actorId = sessionUser && 'id' in sessionUser ? String(sessionUser.id) : 'unknown';

            apiLogger.warn(
                { actorId, path: requestPath },
                '[must-change-password] Blocking request: mustChangePassword flag is set'
            );
            return c.json(PASSWORD_CHANGE_REQUIRED_RESPONSE, 403);
        }

        await next();
    };
}
