import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { createRouter } from '../../../src/utils/create-app';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    PendingWorkService: class {
        listForActor = read;
    }
}));

import { adminPendingWorkRoutes } from '../../../src/routes/pending-work/admin';

it('denies an actor without panel access and serves pending work without caching', async () => {
    const app = createRouter();
    app.use('*', async (c, next) => {
        const allowed = c.req.header('x-test-panel') === 'yes';
        c.set('actor', {
            id: 'operator',
            roles: [RoleEnum.ADMIN],
            permissions: allowed ? [PermissionEnum.ACCESS_PANEL_ADMIN] : []
        });
        await next();
    });
    app.route('/pending-work', adminPendingWorkRoutes);
    const headers = { 'user-agent': 'vitest' };
    expect((await app.request('/pending-work', { headers })).status).toBe(403);
    expect(read).not.toHaveBeenCalled();

    const data = {
        queues: [{ key: 'postModeration', status: 'unavailable', count: null, oldestAt: null }],
        generatedAt: '2026-12-29T12:00:00.000Z'
    };
    read.mockResolvedValue(data);
    const response = await app.request('/pending-work', {
        headers: { ...headers, 'x-test-panel': 'yes' }
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ data });
});
