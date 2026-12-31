import { AdminRevokeOtherSessionsResponseSchema, PermissionEnum } from '@repo/schemas';
import { revokeUserSessions } from '@repo/service-core';
import { HTTPException } from 'hono/http-exception';
import { setAuditRevokedSessionCount } from '../../middlewares/admin-mutation-audit';
import { createAdminRoute } from '../../utils/route-factory';

/** Ends the calling account's other sessions on both surfaces. */
export const adminRevokeOtherSessionsRoute = createAdminRoute({
    method: 'post',
    path: '/sessions/revoke-others',
    summary: 'Revoke other sessions',
    description: 'Revoke all other sessions of the current admin account.',
    tags: ['Auth'],
    requiredPermissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
    responseSchema: AdminRevokeOtherSessionsResponseSchema,
    successStatusCode: 200,
    audit: { entity: 'session', action: 'revoke-others' },
    handler: async (c) => {
        const session = c.get('session');
        const user = c.get('user');
        if (c.get('authSurface') !== 'admin' || !session?.id || !user?.id || c.get('actAs')) {
            throw new HTTPException(401, { message: 'Admin session required' });
        }
        const result = await revokeUserSessions({ userId: user.id, exceptSessionId: session.id });
        setAuditRevokedSessionCount({ c, revokedCount: result.revokedCount });
        return result;
    }
});
