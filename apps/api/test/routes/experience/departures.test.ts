import { ServiceErrorCode } from '@repo/schemas';
import { type EntityChangeData, getAffectedCacheTags } from '@repo/service-core';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { departureService } from '../../../src/routes/experience/departure-service';
import {
    protectedCreateDepartureRoute,
    protectedDeleteDepartureRoute,
    protectedListDeparturesRoute,
    protectedPatchDepartureRoute,
    protectedRepeatDepartureRoute
} from '../../../src/routes/experience/protected/departures';
import { publicListDeparturesRoute } from '../../../src/routes/experience/public/departures';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';

const { scheduleRevalidation } = vi.hoisted(() => ({ scheduleRevalidation: vi.fn() }));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    getRevalidationService: () => ({ scheduleRevalidation })
}));

const experienceId = '12000000-0000-4000-8000-000000000001';
const departureId = '13000000-0000-4000-8000-000000000001';
const actor = {
    id: '11000000-0000-4000-8000-000000000001',
    roles: [],
    permissions: [],
    emailVerified: true
};
const base = `/${experienceId}/departures`;
const row = {
    id: departureId,
    startsAt: '2099-01-01T12:00:00.000Z',
    status: 'FULL' as const,
    capacity: null,
    guideId: null
};
const publicRow = {
    id: row.id,
    startsAt: row.startsAt,
    status: row.status,
    capacity: row.capacity
};

it('purges the parent experience tag on every successful write, but not on reads or errors', async () => {
    scheduleRevalidation.mockClear();
    const list = vi
        .spyOn(departureService, 'listOwn')
        .mockResolvedValue({ data: { items: [], count: 0, limit: 5, enabled: true } });
    const create = vi
        .spyOn(departureService, 'createOwn')
        .mockResolvedValue({ data: { ...row, notes: null } });
    const patch = vi
        .spyOn(departureService, 'patchOwn')
        .mockResolvedValue({ data: { ...row, notes: null } });
    const remove = vi
        .spyOn(departureService, 'deleteOwn')
        .mockResolvedValue({ data: { deleted: true } });
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', actor);
        await next();
    });
    app.route('/', protectedListDeparturesRoute);
    app.route('/', protectedCreateDepartureRoute);
    app.route('/', protectedPatchDepartureRoute);
    app.route('/', protectedDeleteDepartureRoute);
    const json = (method: string, body: object) => ({
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
    expect((await app.request(base, json('POST', { startsAt: 'invalid' }))).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    expect((await app.request(base)).status).toBe(200);
    expect(scheduleRevalidation).not.toHaveBeenCalled();
    expect((await app.request(base, json('POST', { startsAt: row.startsAt }))).status).toBe(201);
    expect(scheduleRevalidation).toHaveBeenCalledTimes(1);
    expect(
        (await app.request(`${base}/${departureId}`, json('PATCH', { status: 'CANCELLED' }))).status
    ).toBe(200);
    expect(scheduleRevalidation).toHaveBeenCalledTimes(2);
    expect((await app.request(`${base}/${departureId}`, { method: 'DELETE' })).status).toBe(200);
    expect(scheduleRevalidation).toHaveBeenCalledTimes(3);
    for (const [event] of scheduleRevalidation.mock.calls as [EntityChangeData][]) {
        expect(getAffectedCacheTags(event)).toContain(`exp-${experienceId}`);
    }
    remove.mockResolvedValueOnce({
        error: { code: ServiceErrorCode.NOT_FOUND, message: 'Departure not found' }
    });
    expect((await app.request(`${base}/${departureId}`, { method: 'DELETE' })).status).toBe(404);
    expect(scheduleRevalidation).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ experienceId, actor }));
    expect(patch).toHaveBeenCalledWith(
        expect.objectContaining({ departureId, data: { status: 'CANCELLED' } })
    );
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ departureId }));
});

it('serves a full departure on the guest route and rejects an invalid listing UUID', async () => {
    const upcoming = vi.spyOn(departureService, 'listUpcoming').mockResolvedValue({
        data: { items: [{ ...publicRow, guide: null, bookable: false, remaining: null }] }
    });
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', createGuestActor());
        await next();
    });
    app.route('/', publicListDeparturesRoute);
    expect((await app.request('/not-uuid/departures')).status).toBe(400);
    expect(upcoming).not.toHaveBeenCalled();
    const response = await app.request(base);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
        data: { items: [{ ...publicRow, guide: null, bookable: false, remaining: null }] }
    });
});

it('answers 404 when repeating a departure of somebody else and purges nothing', async () => {
    // Arrange
    scheduleRevalidation.mockClear();
    vi.spyOn(departureService, 'repeatOwn').mockResolvedValue({
        error: { code: ServiceErrorCode.NOT_FOUND, message: 'Departure not found' }
    });
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', actor);
        await next();
    });
    app.route('/', protectedRepeatDepartureRoute);

    // Act
    const response = await app.request(`${base}/${departureId}/repeat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ until: '2099-12-01' })
    });

    // Assert
    expect(response.status).toBe(404);
    expect(scheduleRevalidation).not.toHaveBeenCalled();
});

it.each([
    [{ unclaimed: false }, undefined, 'ACT_AS_CONFIRMATION_REQUIRED'],
    [{ unclaimed: false }, 'true', undefined],
    [{ unclaimed: true }, 'true', 'ACCOUNT_UNCLAIMED'],
    [undefined, undefined, undefined]
])('hands the service the act-as refusal for %j with header %s', async (access, header, refusal) => {
    // Arrange
    const patch = vi
        .spyOn(departureService, 'patchOwn')
        .mockResolvedValue({ data: { ...row, notes: null } });
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', actor);
        if (access) ctx.set('actAs', access as AppBindings['Variables']['actAs']);
        await next();
    });
    app.route('/', protectedPatchDepartureRoute);

    // Act
    await app.request(`${base}/${departureId}`, {
        method: 'PATCH',
        headers: {
            'content-type': 'application/json',
            ...(header ? { 'X-Act-As-Confirm': header } : {})
        },
        body: JSON.stringify({ status: 'CANCELLED' })
    });

    // Assert
    expect(patch.mock.lastCall?.[0].notifyingRefusal).toBe(refusal);
});
