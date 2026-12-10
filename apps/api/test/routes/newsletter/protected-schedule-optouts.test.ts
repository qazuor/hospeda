import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import {
    listScheduleOptOutsRoute,
    revertScheduleOptOutRoute
} from '../../../src/routes/newsletter/protected/schedule-optouts';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';

const mocks = vi.hoisted(() => ({ listOwn: vi.fn(), revertOwn: vi.fn() }));
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    NewsletterScheduleOptOutModel: class {
        listOwn = mocks.listOwn;
        revertOwn = mocks.revertOwn;
    }
}));

const session = {
    id: '34285f50-b17d-4f15-bf3d-e0931ae78101',
    roles: [RoleEnum.USER],
    permissions: [],
    emailVerified: true
};
const scheduleId = 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0';
const path = '/newsletter/schedule-optouts';
function routes(guest = false) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (ctx, next) => {
        ctx.set('actor', guest ? createGuestActor() : session);
        await next();
    });
    return app.route('/', listScheduleOptOutsRoute).route('/', revertScheduleOptOutRoute);
}

it('lists and reverts only for the session user without newsletter admin permissions', async () => {
    const optedOutAt = new Date('2026-12-01T11:00:00Z');
    const preference = {
        scheduleId,
        publicName: 'Weekly',
        optedOutAt,
        subscriberStatus: 'unsubscribed'
    };
    mocks.listOwn.mockReset().mockResolvedValue([preference]);
    mocks.revertOwn.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const app = routes();

    const list = await app.request(path);
    const reverted = await app.request(`${path}/${scheduleId}`, { method: 'DELETE' });
    const missing = await app.request(`${path}/${scheduleId}`, { method: 'DELETE' });

    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
        data: [{ ...preference, optedOutAt: optedOutAt.toISOString() }]
    });
    expect(reverted.status).toBe(200);
    expect(missing.status).toBe(404);
    expect(mocks.listOwn.mock.calls).toEqual([[{ userId: session.id }]]);
    expect(mocks.revertOwn.mock.calls).toEqual(
        Array.from({ length: 2 }, () => [{ userId: session.id, scheduleId }])
    );
});

it('authenticates before validating the schedule identifier', async () => {
    mocks.revertOwn.mockReset();

    const response = await routes(true).request(`${path}/not-a-uuid`, { method: 'DELETE' });

    expect(response.status).toBe(401);
    expect(mocks.revertOwn.mock.calls).toEqual([]);
});
