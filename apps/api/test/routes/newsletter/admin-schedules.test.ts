import * as schemas from '@repo/schemas';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';
import { env } from '../../../src/utils/env';

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    changeRecurrence: vi.fn(),
    createVersion: vi.fn(),
    listVersions: vi.fn(),
    getVersion: vi.fn(),
    activate: vi.fn(),
    resume: vi.fn(),
    duplicate: vi.fn(),
    listRuns: vi.fn(),
    getRun: vi.fn(),
    simulate: vi.fn(),
    calendar: vi.fn(),
    testSendSimulation: vi.fn(),
    pause: vi.fn(),
    skipNext: vi.fn(),
    skipUntil: vi.fn(),
    end: vi.fn()
}));
vi.mock('../../../src/routes/newsletter/admin/_singletons', () => ({
    getDefaultScheduleService: () => mocks,
    getDefaultCampaignService: vi.fn(),
    _resetCampaignRouteSingletons: vi.fn()
}));
vi.mock('../../../src/middlewares/rate-limit', async (original) => ({
    ...(await original<typeof import('../../../src/middlewares/rate-limit')>()),
    createPerRouteRateLimitMiddleware: () => async (_ctx: unknown, next: () => Promise<void>) =>
        next()
}));

import { newsletterAdminRoutes } from '../../../src/routes/newsletter/admin';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const child = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

it('exports the schedule child parameters and calendar response as shared schemas', () => {
    const {
        NewsletterScheduleVersionParamsSchema: version,
        NewsletterScheduleRunParamsSchema: run,
        NewsletterScheduleCalendarResponseSchema: calendar
    } = schemas;
    expect(version.safeParse({ scheduleId: id, versionId: child }).success).toBe(true);
    expect(version.safeParse({ scheduleId: id, versionId: 'invalid' }).success).toBe(false);
    expect(run.safeParse({ scheduleId: id, runId: child }).success).toBe(true);
    expect(run.safeParse({ scheduleId: id, runId: 'invalid' }).success).toBe(false);
    expect(calendar.element).toBe(schemas.NewsletterScheduleCalendarItemSchema);
});
const base = '/api/v1/admin/newsletter/schedules';
const view = PermissionEnum.NEWSLETTER_SCHEDULE_VIEW;
const write = PermissionEnum.NEWSLETTER_SCHEDULE_WRITE;
const manage = PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE;
const send = PermissionEnum.NEWSLETTER_CAMPAIGN_SEND;
const actor = {
    id,
    roles: [RoleEnum.ADMIN],
    emailVerified: true,
    permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
};
const recurrence = { frequency: 'weekly', weekday: 1, timeOfDayMinutes: 540 };
const version = {
    sendMode: 'auto',
    softCapPolicy: 'respect',
    catchUpWindowHours: 3,
    contentType: 'offers',
    enabledLocales: ['es'],
    blocks: [],
    bodies: [
        {
            locale: 'es',
            subject: 'Subject',
            publicName: 'Edition',
            bodyJson: { type: 'doc', content: [] }
        }
    ]
};
const creation = { name: 'Digest', recurrence, version };

function request({
    path = '',
    method = 'GET',
    permission = view,
    body,
    guest = false
}: {
    readonly path?: string;
    readonly method?: string;
    readonly permission?: PermissionEnum;
    readonly body?: unknown;
    readonly guest?: boolean;
}) {
    const user = { ...actor, permissions: [...actor.permissions, permission] };
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (ctx, next) => {
        ctx.set('actor', guest ? createGuestActor() : user);
        await next();
    });
    app.route('/api/v1/admin/newsletter', newsletterAdminRoutes);
    return {
        user,
        response: app.request(`${base}${path}`, {
            method,
            headers: {
                'user-agent': 'vitest',
                ...(body === undefined ? {} : { 'content-type': 'application/json' })
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
    };
}

beforeEach(() => vi.resetAllMocks());

describe('admin newsletter schedules', () => {
    it.each([
        { guest: true, permission: manage, status: 401, code: 'UNAUTHORIZED' },
        { guest: false, permission: write, status: 403, code: 'FORBIDDEN' },
        { guest: false, permission: manage, status: 400, code: 'VALIDATION_ERROR' }
    ])('enforces error precedence ($status) before calling the service', async ({
        status,
        code,
        ...identity
    }) => {
        const { response } = request({
            ...identity,
            path: '/not-a-uuid/skip-until',
            method: 'POST',
            body: { until: 'bad' }
        });
        const res = await response;
        expect(res.status).toBe(status);
        expect(await res.json()).toMatchObject({ error: { code } });
        expect(mocks.skipUntil.mock.calls).toEqual([]);
    });

    it('rejects an editor with campaign write but no schedule view', async () => {
        const res = await request({ permission: PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE })
            .response;
        expect(res.status).toBe(403);
        expect(mocks.list.mock.calls).toEqual([]);
    });

    it('routes config literally and reads the configured value', async () => {
        const res = await request({ path: '/config' }).response;
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            data: { weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP, softCapDays: 7 }
        });
        expect(mocks.get.mock.calls).toEqual([]);
    });

    it.each([
        { path: '?page=2&pageSize=3&state=paused', operation: 'list', args: { state: 'paused' } },
        {
            path: `/${id}/versions?page=2&pageSize=3`,
            operation: 'listVersions',
            args: { scheduleId: id }
        },
        {
            path: `/${id}/runs?page=2&pageSize=3&status=sent`,
            operation: 'listRuns',
            args: { scheduleId: id, status: 'sent' }
        }
    ] as const)('validates page and pageSize for $operation', async ({ path, operation, args }) => {
        mocks[operation].mockResolvedValue({
            data: { items: [], total: 10, page: 2, pageSize: 3 }
        });
        const { user, response } = request({ path });
        const res = await response;
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            data: { pagination: { page: 2, pageSize: 3, total: 10 } }
        });
        expect(mocks[operation].mock.calls).toEqual([[user, { ...args, page: 2, pageSize: 3 }]]);
    });

    it('rejects limit and missing contentType without calling the service', async () => {
        const list = await request({ path: '?limit=2' }).response;
        const { contentType: _contentType, ...missing } = version;
        const create = await request({
            method: 'POST',
            permission: write,
            body: { ...creation, version: missing }
        }).response;
        expect([list.status, create.status]).toEqual([400, 400]);
        expect(mocks.list.mock.calls).toEqual([]);
        expect(mocks.create.mock.calls).toEqual([]);
    });

    it('returns 422 with the unavailable-mode code for a well-formed window', async () => {
        const body = { ...creation, version: { ...version, sendMode: 'window' } };
        mocks.create.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                reason: 'SEND_MODE_NOT_AVAILABLE',
                message: 'Unavailable'
            }
        });
        const { user, response } = request({ method: 'POST', permission: write, body });
        const res = await response;
        expect(res.status).toBe(422);
        expect(await res.json()).toMatchObject({ error: { code: 'SEND_MODE_NOT_AVAILABLE' } });
        expect(mocks.create.mock.calls).toEqual([[user, expect.objectContaining(body)]]);
    });

    it('rejects non-empty pause payloads and invalid calendar counts before dispatch', async () => {
        const pause = await request({
            path: `/${id}/pause`,
            method: 'POST',
            permission: manage,
            body: { unknown: true }
        }).response;
        const calendar = await request({ path: `/${id}/calendar?count=53` }).response;

        expect([pause.status, calendar.status]).toEqual([400, 400]);
        expect(mocks.pause.mock.calls).toEqual([]);
        expect(mocks.calendar.mock.calls).toEqual([]);
    });

    it.each([
        { operation: 'get', path: `/${id}`, method: 'GET', permission: view, args: {} },
        {
            operation: 'create',
            path: '',
            method: 'POST',
            permission: write,
            body: creation,
            args: creation
        },
        {
            operation: 'rename',
            path: `/${id}`,
            method: 'PATCH',
            permission: write,
            body: { name: 'New name' },
            args: { name: 'New name' }
        },
        {
            operation: 'changeRecurrence',
            path: `/${id}/recurrence`,
            method: 'PATCH',
            permission: manage,
            body: { recurrence },
            args: { data: { recurrence } }
        },
        {
            operation: 'createVersion',
            path: `/${id}/versions`,
            method: 'POST',
            permission: write,
            body: { ...version, expectedVersionId: id },
            args: { version, expectedVersionId: id }
        },
        {
            operation: 'activate',
            path: `/${id}/activate`,
            method: 'POST',
            permission: manage,
            args: {}
        },
        {
            operation: 'resume',
            path: `/${id}/resume`,
            method: 'POST',
            permission: manage,
            args: {}
        },
        {
            operation: 'duplicate',
            path: `/${id}/duplicate`,
            method: 'POST',
            permission: write,
            args: {}
        },
        {
            operation: 'getVersion',
            path: `/${id}/versions/${child}`,
            method: 'GET',
            permission: view,
            args: { versionId: child }
        },
        {
            operation: 'getRun',
            path: `/${id}/runs/${child}`,
            method: 'GET',
            permission: view,
            args: { runId: child }
        },
        {
            operation: 'pause',
            path: `/${id}/pause`,
            method: 'POST',
            permission: manage,
            body: {},
            args: {}
        },
        {
            operation: 'skipNext',
            path: `/${id}/skip-next`,
            method: 'POST',
            permission: manage,
            args: {}
        },
        {
            operation: 'skipUntil',
            path: `/${id}/skip-until`,
            method: 'POST',
            permission: manage,
            body: { until: null },
            args: { until: null }
        },
        { operation: 'end', path: `/${id}/end`, method: 'POST', permission: manage, args: {} }
    ] as const)('dispatches $operation with the declared permission and preserves service errors', async (sample) => {
        const { operation, args, ...input } = sample;
        mocks[operation].mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'Not found' }
        });
        const { user, response } = request(input);
        const res = await response;
        const payload = await res.json();
        expect(res.status, JSON.stringify(payload)).toBe(404);
        expect(payload).toMatchObject({ error: { code: 'NOT_FOUND' } });
        const expected = operation === 'create' ? args : { ...args, scheduleId: id };
        expect(mocks[operation].mock.calls).toEqual([[user, expect.objectContaining(expected)]]);
    });

    it.each([
        { operation: 'pause', reason: 'SCHEDULE_ENDED' },
        { operation: 'resume', reason: 'SCHEDULE_ENDED' },
        { operation: 'pause', reason: 'SCHEDULE_RUN_IN_FLIGHT' },
        { operation: 'resume', reason: 'SCHEDULE_RUN_IN_FLIGHT' },
        { operation: 'end', reason: 'SCHEDULE_RUN_IN_FLIGHT' }
    ] as const)('maps $operation with $reason to a typed conflict', async ({
        operation,
        reason
    }) => {
        mocks[operation].mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                reason,
                message: 'Schedule conflict'
            }
        });
        const { user, response } = request({
            permission: manage,
            method: 'POST',
            path: `/${id}/${operation}`
        });
        const res = await response;
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({
            error: { code: 'ALREADY_EXISTS', reason }
        });
        expect(mocks[operation].mock.calls).toEqual([[user, { scheduleId: id }]]);
    });

    it('requires the editor base version and exposes a typed stale-write conflict', async () => {
        const params = { path: `/${id}/versions`, method: 'POST', permission: write };
        expect((await request({ ...params, body: version }).response).status).toBe(400);
        expect(mocks.createVersion).not.toHaveBeenCalled();

        mocks.createVersion.mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                reason: 'SCHEDULE_VERSION_CONFLICT',
                message: 'Stale draft'
            }
        });
        const response = await request({ ...params, body: { ...version, expectedVersionId: id } })
            .response;
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: { reason: 'SCHEDULE_VERSION_CONFLICT' }
        });
    });

    it('passes view-only simulation, calendar defaults and send-only test delivery to the service', async () => {
        const simulation = {
            simulationId: id,
            versionNumber: 1,
            perLocale: [],
            report: { blocks: [] },
            warnings: [],
            wouldSkip: null,
            nextSlotHasSkipNextRun: false,
            excludedByMissingLocale: { total: 5, byLocale: { en: 3, pt: 2 } }
        };
        mocks.simulate.mockResolvedValue({ data: simulation });
        mocks.calendar.mockResolvedValue({ data: [] });
        mocks.testSendSimulation.mockResolvedValue({
            data: { sent: true, sentTo: 'actor@example.com' }
        });

        const preview = request({ method: 'POST', path: `/${id}/simulate` });
        const calendar = request({ path: `/${id}/calendar` });
        const delivery = request({
            method: 'POST',
            path: `/${id}/simulate/test-send`,
            permission: send,
            body: { locale: 'es', simulationId: id }
        });
        const results = await Promise.all([preview.response, calendar.response, delivery.response]);

        expect(results.map(({ status }) => status)).toEqual([200, 200, 200]);
        expect(await results[0]?.json()).toMatchObject({ data: simulation });
        expect(mocks.simulate.mock.calls).toEqual([[preview.user, { scheduleId: id }]]);
        expect(mocks.calendar.mock.calls).toEqual([[calendar.user, { scheduleId: id, count: 10 }]]);
        expect(mocks.testSendSimulation.mock.calls).toEqual([
            [delivery.user, { scheduleId: id, locale: 'es', simulationId: id }]
        ]);
    });

    it.each([
        'recurrence',
        'pause',
        'skip-next',
        'skip-until',
        'end',
        'simulate/test-send'
    ])('denies write-only access to %s', async (path) => {
        const res = await request({
            path: `/${id}/${path}`,
            method: path === 'recurrence' ? 'PATCH' : 'POST',
            permission: write
        }).response;
        expect(res.status).toBe(403);
        expect(Object.values(mocks).flatMap((mock) => mock.mock.calls)).toEqual([]);
    });
});
