import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';
import { createRouter } from '../../../src/utils/create-app';

const { revoke, record } = vi.hoisted(() => ({ revoke: vi.fn(), record: vi.fn() }));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    revokeUserSessions: revoke
}));
vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => ({
    recordAdminMutation: record
}));

import { adminRevokeOtherSessionsRoute } from '../../../src/routes/auth/admin-revoke-other-sessions';

function mountRoute(permissions: PermissionEnum[]) {
    const app = createRouter();
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: 'actor-id',
            roles: [RoleEnum.ADMIN],
            permissions
        });
        c.set('authSurface', 'admin');
        c.set('session', { id: 'current-session' } as AppBindings['Variables']['session']);
        c.set('user', { id: 'actor-id' } as AppBindings['Variables']['user']);
        await next();
    });
    app.route('/', adminRevokeOtherSessionsRoute);
    return app;
}

it('keeps the current session and gives audit only the count', async () => {
    const app = mountRoute([PermissionEnum.ACCESS_PANEL_ADMIN]);
    revoke.mockResolvedValue({ revokedCount: 2 });
    record.mockResolvedValue({ id: 'intent-id' });

    const response = await app.request('/sessions/revoke-others', {
        method: 'POST',
        headers: { 'user-agent': 'vitest' }
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { revokedCount: 2 } });
    expect(revoke).toHaveBeenCalledExactlyOnceWith({
        userId: 'actor-id',
        exceptSessionId: 'current-session'
    });
    expect(record).toHaveBeenLastCalledWith(
        expect.objectContaining({
            actorId: 'actor-id',
            entity: 'session',
            action: 'revoke-others',
            revokedCount: 2,
            changedFields: []
        })
    );
    expect(JSON.stringify(record.mock.calls)).not.toContain('current-session');
});

it('returns 403 for a panel session without the required permission', async () => {
    revoke.mockReset().mockResolvedValue({ revokedCount: 2 });
    const response = await mountRoute([PermissionEnum.ACCESS_API_ADMIN]).request(
        '/sessions/revoke-others',
        { method: 'POST', headers: { 'user-agent': 'vitest' } }
    );
    expect(response.status).toBe(403);
    expect(revoke).not.toHaveBeenCalled();
});

it('publishes the session revocation event in the shared audit catalog', async () => {
    const { AuditEventType } = await vi.importActual<typeof import('@repo/logger')>('@repo/logger');
    expect(AuditEventType).toHaveProperty(
        'AUTH_OTHER_SESSIONS_REVOKED',
        'auth.other_sessions.revoked'
    );
});
