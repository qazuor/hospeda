import { buildSearchCondition } from '@repo/db';
import { EntityOptionsListSchema, PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { adminHostTradeOptionsRoute } from '../../src/routes/host-trade/admin/options';
import { adminPostOptionsRoute } from '../../src/routes/post/admin/options';
import type { AppBindings } from '../../src/types';

const calls = vi.hoisted(() => ({ posts: vi.fn(), hostTrades: vi.fn() }));
vi.mock('@repo/db', async (original) => {
    const db = await original<typeof import('@repo/db')>();
    return {
        ...db,
        buildSearchCondition: vi.fn(db.buildSearchCondition),
        PostModel: class extends db.PostModel {
            findAll = calls.posts;
        },
        HostTradeModel: class extends db.HostTradeModel {
            findAll = calls.hostTrades;
        }
    };
});

const identity = { id: 'aa000000-0000-4000-8000-000000000001', slug: 'notas-del-litoral' };
beforeEach(() => {
    vi.clearAllMocks();
    calls.posts.mockResolvedValue({
        items: [{ ...identity, title: 'Notas del litoral', content: 'private' }]
    });
    calls.hostTrades.mockResolvedValue({
        items: [{ ...identity, name: 'Notas del litoral', email: 'private' }]
    });
});

const PANEL_READER = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.POST_VIEW_ALL,
    PermissionEnum.HOST_TRADE_VIEW_ALL
];

function appFor(permissions: readonly PermissionEnum[]) {
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', {
            id: identity.id,
            roles: [RoleEnum.EDITOR],
            permissions: [...permissions],
            emailVerified: true
        });
        await next();
    });
    app.route('/posts', adminPostOptionsRoute);
    app.route('/host-trades', adminHostTradeOptionsRoute);
    return app;
}

it.each([
    { path: '/posts/options', column: 'title', read: calls.posts, where: {} },
    {
        path: '/host-trades/options',
        column: 'name',
        read: calls.hostTrades,
        where: { deletedAt: null }
    }
])('searches by display name and returns only selector identities at $path', async ({
    path,
    column,
    read,
    where
}) => {
    const response = await appFor(PANEL_READER).request(`${path}?q=litoral&limit=5`);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    const expected = { items: [{ ...identity, label: 'Notas del litoral' }] };
    expect(data).toEqual(expected);
    expect(EntityOptionsListSchema.parse(data)).toEqual(expected);
    expect(buildSearchCondition).toHaveBeenCalledWith('litoral', [column], expect.anything());
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0]?.[0]).toEqual(where);
    expect(read.mock.calls[0]?.[1]).toEqual({ page: 1, pageSize: 5 });
});

it('rejects unauthorized or invalid requests before reading options', async () => {
    expect((await appFor([]).request('/posts/options')).status).toBe(403);
    // Entering the panel is not enough to read these catalogs.
    const panelOnly = appFor([PermissionEnum.ACCESS_PANEL_ADMIN]);
    expect((await panelOnly.request('/posts/options')).status).toBe(403);
    expect((await panelOnly.request('/host-trades/options')).status).toBe(403);
    expect((await appFor(PANEL_READER).request('/host-trades/options?limit=101')).status).toBe(400);
    expect(calls.posts).not.toHaveBeenCalled();
    expect(calls.hostTrades).not.toHaveBeenCalled();
});
