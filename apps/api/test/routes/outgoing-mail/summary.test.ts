import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, expect, it, vi } from 'vitest';
import { adminOutgoingMailRoutes } from '../../../src/routes/outgoing-mail/admin';
import { injectClock } from '../../../src/utils/clock';
import { createRouter } from '../../../src/utils/create-app';

const summarize = vi.hoisted(() => vi.fn());
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    outgoingMailModel: { summarize }
}));

const now = new Date('2040-01-08T12:00:00Z');
beforeEach(() => {
    summarize.mockReset();
    injectClock({ clock: { now: () => now } });
});

it.each([
    [0, null, 'unknown', null],
    [5, null, 'no_notices', null],
    [1, new Date('2040-01-07T11:59:59.999Z'), 'unknown', null],
    [0, new Date('2040-01-07T11:59:59.999Z'), 'ok', null],
    [5, new Date('2040-01-07T12:00:00Z'), 'ok', 0]
] as const)('reports %s sends and last notice %s as %s', async (sent, lastNoticeAt, state, delivered) => {
    const app = createRouter();
    app.use('*', async (ctx, next) => {
        ctx.set('actor', {
            id: crypto.randomUUID(),
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.DIRECT_EMAIL_VIEW]
        });
        await next();
    });
    app.route('/outgoing-mail', adminOutgoingMailRoutes);
    summarize.mockResolvedValue({
        lastNoticeAt,
        windows: [
            {
                period: '24h',
                sent,
                delivered: 0,
                bounced: 0,
                blocked: 0,
                failed: 0,
                suppressed: 0,
                withoutNotice: sent
            }
        ]
    });
    const response = await app.request('/outgoing-mail/summary');
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({
        provider: { lastNoticeAt: lastNoticeAt?.toISOString() ?? null, state },
        windows: [{ delivered }]
    });
    expect(summarize).toHaveBeenCalledWith({
        now,
        dayAgo: new Date('2040-01-07T12:00:00Z'),
        weekAgo: new Date('2040-01-01T12:00:00Z')
    });
});
