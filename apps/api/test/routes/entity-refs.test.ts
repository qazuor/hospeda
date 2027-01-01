import { PermissionEnum as P, ResolveEntityRefsOutputSchema, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, expect, it, vi } from 'vitest';
import { adminResolveEntityRefsRoute } from '../../src/routes/entity-ref/resolve';
import type { AppBindings } from '../../src/types';

const model = vi.hoisted(() => ({
    findPosts: vi.fn(),
    findUsers: vi.fn(),
    findHostTrades: vi.fn()
}));
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    entityRefModel: model
}));

const first = { type: 'post', id: 'aa000000-0000-4000-8000-000000000001' };
const second = { ...first, id: 'aa000000-0000-4000-8000-000000000002' };
const missing = { ...first, id: 'aa000000-0000-4000-8000-000000000003' };
const user = { ...first, type: 'user' };
const denied = { ...first, type: 'hostTrade' };

function resolve(
    refs: readonly unknown[],
    permissions: P[] = [P.ACCESS_PANEL_ADMIN, P.POST_VIEW_ALL, P.USER_READ_ALL]
) {
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', {
            id: user.id,
            roles: [RoleEnum.EDITOR],
            permissions,
            emailVerified: true
        });
        await next();
    });
    app.route('/api/v1/admin/entity-refs', adminResolveEntityRefsRoute);
    return app.request('/api/v1/admin/entity-refs/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refs })
    });
}

beforeEach(() => {
    vi.resetAllMocks();
    model.findUsers.mockResolvedValue([]);
    model.findPosts.mockResolvedValue([
        { id: first.id, name: 'Paseos del litoral', deletedAt: null },
        { id: second.id, name: 'Bitácora', deletedAt: new Date() }
    ]);
});

it('resolves mixed rows in one lookup per allowed type, including duplicate IDs only once', async () => {
    const response = await resolve([
        first,
        second,
        denied,
        user,
        missing,
        { ...first, id: first.id.toUpperCase() }
    ]);
    expect(response.status).toBe(200);
    const { refs } = ResolveEntityRefsOutputSchema.parse((await response.json()).data);
    expect(refs).toEqual([
        { ...first, name: 'Paseos del litoral', context: [], status: 'ok' },
        { ...second, name: 'Bitácora', context: [], status: 'deleted' },
        { ...denied, name: null, context: [], status: 'forbidden' },
        { ...user, name: null, context: [], status: 'missing' },
        { ...missing, name: null, context: [], status: 'missing' }
    ]);
    expect(model.findPosts.mock.calls).toEqual([[{ ids: [first.id, second.id, missing.id] }]]);
    expect(model.findUsers.mock.calls).toEqual([[{ ids: [user.id] }]]);
    expect(model.findHostTrades).not.toHaveBeenCalled();
});

it('rejects a request without panel access even with entity permission', async () => {
    expect((await resolve([first], [P.POST_VIEW_ALL])).status).toBe(403);
    expect(model.findPosts).not.toHaveBeenCalled();
});

it('rejects more than 100 IDs or an unknown type before lookup', async () => {
    expect((await resolve(Array.from({ length: 101 }, () => first))).status).toBe(400);
    expect((await resolve([{ ...first, type: 'unknown' }])).status).toBe(400);
    expect(model.findPosts).not.toHaveBeenCalled();
});

it('returns a request error when the lookup fails', async () => {
    model.findPosts.mockRejectedValueOnce(new Error('database offline'));
    expect((await resolve([first])).status).toBe(500);
});
