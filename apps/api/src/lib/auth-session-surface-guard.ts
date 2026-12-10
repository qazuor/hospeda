/**
 * @file auth-session-surface-guard.ts
 * @description Better Auth plugin that refuses a session minted by another
 * surface (HOS-2766 §6.5, AC-6). Defense in depth.
 *
 * Each surface signs its cookies with its own secret, so a web token renamed
 * to the admin cookie should never verify on the admin instance. This plugin
 * exists for the day that configuration is wrong (the same secret in both
 * variables): the admin instance would then accept the web row, and an admin
 * `sign-out` could delete it. A `hooks.before` on EVERY endpoint of the
 * instance reads the session and, when its `surface` is not the instance's,
 * throws 401 `SESSION_SURFACE_MISMATCH` before the endpoint runs.
 *
 * Installed on the admin instance only: on the web it would cost one more
 * session read per request on the most called endpoint. The API side of the
 * same check (`authMiddleware`) covers both surfaces for `/api/v1/*`.
 *
 * Not affected: requests without a session (the endpoint decides).
 */

import type { AuthSurface } from '@repo/config';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { apiLogger } from '../utils/logger';

/** Error code of a session presented to the instance of another surface. */
export const SESSION_SURFACE_MISMATCH = 'SESSION_SURFACE_MISMATCH';

/** Arguments for {@link createSessionSurfaceGuard}. RO-RO. */
export interface CreateSessionSurfaceGuardArgs {
    /** The surface of the instance the plugin is installed on. */
    readonly surface: AuthSurface;
}

/**
 * Builds the plugin that refuses sessions of a foreign surface.
 *
 * @param args - {@link CreateSessionSurfaceGuardArgs}
 * @returns The Better Auth plugin
 */
export function createSessionSurfaceGuard({
    surface
}: CreateSessionSurfaceGuardArgs): BetterAuthPlugin {
    return {
        id: 'hospeda-session-surface-guard',
        hooks: {
            before: [
                {
                    matcher: () => true,
                    handler: createAuthMiddleware(async (ctx) => {
                        const found = await getSessionFromCtx(ctx);
                        if (!found) {
                            return; // no session; the endpoint decides
                        }
                        const sessionSurface: unknown = (
                            found.session as { readonly surface?: unknown }
                        ).surface;
                        if (sessionSurface === surface) {
                            return;
                        }
                        apiLogger.warn(
                            {
                                userId: found.user.id,
                                expectedSurface: surface,
                                sessionSurface,
                                path: ctx.path
                            },
                            '[auth] Refused a session minted by another surface'
                        );
                        throw new APIError('UNAUTHORIZED', {
                            code: SESSION_SURFACE_MISMATCH,
                            message: 'This session belongs to another app.'
                        });
                    })
                }
            ]
        }
    };
}
