/**
 * The owner's routes for the export link of one unit (HOS-4089):
 *   GET, POST, DELETE /:id/units/:unitId/calendar-export
 * the order of the refusals, who may use them and that the URL shows once. What each operation
 * leaves in the database is in `test/integration/calendar-export/unit-export.test.ts`.
 */

import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../../src/middlewares/response';
import type { AppBindings } from '../../../../src/types';
import { apiLogger } from '../../../../src/utils/logger';

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const UNIT_ID = '55555555-5555-4555-8555-555555555555';
const TOKEN = 'Z'.repeat(43);

const mocks = vi.hoisted(() => ({
    readAccommodation: vi.fn(),
    getState: vi.fn(),
    issue: vi.fn(),
    revoke: vi.fn(),
    isLiveUnit: vi.fn(),
    entitled: { value: true },
    hasCoverage: { value: true }
}));

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: vi.fn(async () => ({
            facts: {
                ownerId: '11111111-1111-4111-8111-111111111111',
                publicationStatus: 'PUBLISHED'
            },
            ownerId: '11111111-1111-4111-8111-111111111111'
        })),
        billing: {
            coverage: vi.fn(async () => ({
                covered: false,
                sources: mocks.hasCoverage.value
                    ? [
                          {
                              type: 'BASE',
                              reference: { kind: 'PLAN_VERSION', planVersionId: 'base' },
                              scope: 'VERTICAL',
                              target: null,
                              since: new Date('2025-01-01'),
                              until: 'NEVER_EXPIRES',
                              charged: null,
                              floor: null
                          }
                      ]
                    : []
            }))
        },
        effectiveSet: vi.fn(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    ...(mocks.entitled.value
                        ? [
                              {
                                  key: 'can_sync_external_calendar',
                                  value: 1,
                                  strategy: 'MAX' as const
                              }
                          ]
                        : [])
                ]
            })
        )
    })
}));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return { ...actual, assertOccupancyReadAccess: mocks.readAccommodation };
});

vi.mock('../../../../src/services/calendar-export/calendar-export.service', () => ({
    getCalendarExportState: mocks.getState,
    isLiveUnitOfListing: mocks.isLiveUnit,
    issueCalendarExport: mocks.issue,
    revokeCalendarExport: mocks.revoke
}));

const { protectedUnitCalendarExportRoutes } = await import(
    '../../../../src/routes/accommodation/protected/units/calendarExport.js'
);

const owner = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE],
    emailVerified: true
};
const guest = { ...owner, roles: [RoleEnum.GUEST], permissions: [] };
const stranger = {
    ...owner,
    id: '22222222-2222-4222-8222-222222222222',
    permissions: [
        PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.ACCOMMODATION_VIEW_ALL
    ]
};
const url = `/${ACCOMMODATION_ID}/units/${UNIT_ID}/calendar-export`;
const METHODS = ['GET', 'POST', 'DELETE'] as const;
const SCOPE = { accommodationId: ACCOMMODATION_ID, unitId: UNIT_ID };
const ISSUED_AT = new Date('2026-12-06T10:00:00.000Z');

function request(method: string, { path = url, actor = owner as typeof owner } = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', actor);
        return next();
    });
    for (const route of protectedUnitCalendarExportRoutes) app.route('/', route);
    return app.request(path, { method });
}

const noServiceRan = () => {
    for (const spy of [mocks.getState, mocks.issue, mocks.revoke]) {
        expect(spy).not.toHaveBeenCalled();
    }
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.entitled.value = true;
    mocks.hasCoverage.value = true;
    mocks.isLiveUnit.mockResolvedValue(true);
    mocks.readAccommodation.mockResolvedValue({
        id: ACCOMMODATION_ID,
        ownerId: OWNER_ID,
        family: 'COMPLEX',
        publicationStatus: PublicationStatusEnum.PUBLISHED
    });
    mocks.getState.mockResolvedValue({ active: true, issuedAt: ISSUED_AT, rotatedAt: ISSUED_AT });
    mocks.issue.mockResolvedValue({ token: TOKEN, issuedAt: ISSUED_AT, rotatedAt: ISSUED_AT });
    mocks.revoke.mockResolvedValue({ revoked: true });
});

afterEach(() => vi.restoreAllMocks());

describe.each(METHODS)('%s /:id/units/:unitId/calendar-export', (method) => {
    it('answers 401, 403 and 400 in that order, before any read', async () => {
        const path = `/${ACCOMMODATION_ID}/units/not-a-uuid/calendar-export`;
        for (const { actor, status } of [
            { actor: guest, status: 401 },
            { actor: { ...owner, permissions: [] }, status: 403 },
            { actor: owner, status: 400 }
        ]) {
            expect((await request(method, { path, actor })).status).toBe(status);
        }
        expect(mocks.readAccommodation).not.toHaveBeenCalled();
        expect(mocks.isLiveUnit).not.toHaveBeenCalled();
    });

    it('answers 404 to a stranger, staff included, without looking for the unit', async () => {
        const response = await request(method, { actor: stranger });

        expect(response.status).toBe(404);
        expect(mocks.isLiveUnit).not.toHaveBeenCalled();
        noServiceRan();
    });

    it('answers 404 for a unit that is deleted or of another listing', async () => {
        mocks.isLiveUnit.mockResolvedValue(false);

        const response = await request(method);

        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(mocks.isLiveUnit).toHaveBeenCalledExactlyOnceWith(SCOPE);
        noServiceRan();
    });

    it('is never stored by a cache', async () => {
        expect((await request(method)).headers.get('Cache-Control')).toBe('private, no-store');
    });
});

describe('issuing the link of a unit', () => {
    it('shows the URL once and writes the token to no log', async () => {
        const sinks = (['info', 'warn', 'error', 'debug'] as const).map((level) =>
            vi.spyOn(apiLogger, level)
        );
        const response = await request('POST');

        expect(response.status).toBe(201);
        const text = await response.text();
        expect(JSON.parse(text).data.url).toBe(
            `http://localhost:3001/api/v1/public/calendar-exports/${TOKEN}.ics`
        );
        expect(text.split(TOKEN)).toHaveLength(2);
        expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ ...SCOPE, ownerId: OWNER_ID });
        expect(JSON.stringify(sinks.map((sink) => sink.mock.calls))).not.toContain(TOKEN);
    });

    it.each(['entitled', 'hasCoverage'] as const)('answers 403 without %s', async (missing) => {
        mocks[missing].value = false;

        expect((await request('POST')).status).toBe(403);
        noServiceRan();
    });

    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.PURGED
    ])('answers 404 for a %s listing', async (publicationStatus) => {
        mocks.readAccommodation.mockResolvedValue({
            id: ACCOMMODATION_ID,
            ownerId: OWNER_ID,
            family: 'COMPLEX',
            publicationStatus
        });

        expect((await request('POST')).status).toBe(404);
        noServiceRan();
    });
});

describe('reading and revoking the link of a unit', () => {
    beforeEach(() => {
        mocks.entitled.value = false;
        mocks.hasCoverage.value = false;
    });

    it('reads the state without the URL, also without a plan', async () => {
        const response = await request('GET');

        expect(response.status).toBe(200);
        expect(Object.keys((await response.json()).data).sort()).toEqual([
            'active',
            'issuedAt',
            'rotatedAt'
        ]);
        expect(mocks.getState).toHaveBeenCalledExactlyOnceWith({ ...SCOPE, ownerId: OWNER_ID });
    });

    it('revokes only that unit, also without a plan', async () => {
        const response = await request('DELETE');

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ revoked: true });
        expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith(SCOPE);
    });
});
