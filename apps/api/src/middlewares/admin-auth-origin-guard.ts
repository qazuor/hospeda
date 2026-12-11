/**
 * @file admin-auth-origin-guard.ts
 * @description Refuses requests to the admin Better Auth router whose
 * `Origin` is not the admin app's (HOS-2766 I-2).
 *
 * The admin cookie is scoped to the apex domain and the global CORS policy
 * trusts the web origin with credentials, so without this a script on the
 * web origin could call `/api/admin-auth/get-session` (or any other action)
 * with a staff member's admin session. See `lib/admin-origin-guard.ts` for the
 * rule and its limit.
 */

import type { Context, Next } from 'hono';
import { isOriginRefusedForAdmin, resolveAdminOrigin } from '../lib/admin-origin-guard';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';

/**
 * Creates the middleware to mount in front of the admin Better Auth router.
 *
 * `OPTIONS` is skipped: a preflight carries no cookie and is answered by the
 * CORS layer before routing; the request that follows is the one checked.
 *
 * @returns Hono middleware answering 403 `FORBIDDEN` for a foreign Origin.
 */
export const adminAuthOriginGuard = () => async (c: Context, next: Next) => {
    if (c.req.method === 'OPTIONS') {
        await next();
        return;
    }

    const originHeader = c.req.header('origin');
    if (
        isOriginRefusedForAdmin({
            originHeader,
            adminOrigin: resolveAdminOrigin({ adminUrl: env.HOSPEDA_ADMIN_URL })
        })
    ) {
        apiLogger.warn(
            { path: c.req.path, origin: originHeader },
            'Admin auth request refused: Origin is not the admin origin'
        );
        return c.json(
            {
                success: false as const,
                error: {
                    code: 'FORBIDDEN',
                    message: 'This endpoint is only available from the admin app'
                }
            },
            403
        );
    }

    await next();
};
