/**
 * Owner iCal export management routes (HOS-2588):
 *   GET    /:id/calendar-sync/export   status only, never the URL
 *   POST   /:id/calendar-sync/export   issue or regenerate (URL shown once), entitlement gated
 *   DELETE /:id/calendar-sync/export   idempotent revoke, not entitlement gated
 *
 * Same mock strategy as `calendar-ical.test.ts`: actor injected into the
 * context, the ownership assertion replaced by a controllable mock, the
 * listing-access ports faked so the entitlement is switchable.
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

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'Z'.repeat(43);

const mocks = vi.hoisted(() => ({
    readAccommodation: vi.fn(),
    getState: vi.fn(),
    issue: vi.fn(),
    revoke: vi.fn(),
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
    issueCalendarExport: mocks.issue,
    revokeCalendarExport: mocks.revoke
}));

const {
    protectedCalendarExportStatusRoute,
    protectedCalendarExportIssueRoute,
    protectedCalendarExportRevokeRoute
} = await import('../../../../src/routes/accommodation/protected/calendarExport.js');

function buildApp(actor: { id: string; roles: RoleEnum[]; permissions: PermissionEnum[] }) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', actor);
        return next();
    });
    app.route('/', protectedCalendarExportStatusRoute);
    app.route('/', protectedCalendarExportIssueRoute);
    app.route('/', protectedCalendarExportRevokeRoute);
    return app;
}

const owner = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE]
};
const url = `/${ACCOMMODATION_ID}/calendar-sync/export`;
const foreign = {
    ...owner,
    id: '22222222-2222-4222-8222-222222222222',
    permissions: [
        PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.ACCOMMODATION_VIEW_ALL
    ]
};

beforeEach(() => {
    mocks.entitled.value = true;
    mocks.hasCoverage.value = true;
    mocks.readAccommodation.mockResolvedValue({
        id: ACCOMMODATION_ID,
        ownerId: OWNER_ID,
        family: 'SINGLE',
        publicationStatus: PublicationStatusEnum.PUBLISHED
    });
    mocks.getState.mockResolvedValue({ active: false, issuedAt: null, rotatedAt: null });
    mocks.issue.mockResolvedValue({
        token: TOKEN,
        issuedAt: new Date('2026-12-06T10:00:00.000Z'),
        rotatedAt: new Date('2026-12-06T10:00:00.000Z')
    });
    mocks.revoke.mockResolvedValue({ revoked: true });
});

afterEach(() => {
    vi.clearAllMocks();
});

it.each([
    'GET',
    'POST',
    'DELETE'
])('enforces auth and permission before input shape for %s', async (method) => {
    const malformed = '/not-a-uuid/calendar-sync/export';
    const guest = { ...foreign, roles: [RoleEnum.GUEST], permissions: [] };

    for (const { actor, status, code } of [
        { actor: guest, status: 401, code: ServiceErrorCode.UNAUTHORIZED },
        { actor: { ...owner, permissions: [] }, status: 403, code: ServiceErrorCode.FORBIDDEN },
        { actor: owner, status: 400, code: ServiceErrorCode.VALIDATION_ERROR }
    ]) {
        const response = await buildApp(actor).request(malformed, { method });
        expect(response.status).toBe(status);
        expect((await response.json()).error.code).toBe(code);
    }
    expect(mocks.readAccommodation).not.toHaveBeenCalled();
});

describe('POST /:id/calendar-sync/export', () => {
    it('issues the URL once, private and uncacheable, pinned to the listing owner', async () => {
        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(201);
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        const body = await res.json();
        expect(body.data.url).toBe(
            `http://localhost:3001/api/v1/public/calendar-exports/${TOKEN}.ics`
        );
        expect(mocks.issue).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            ownerId: OWNER_ID
        });
    });

    it('refuses an owner without the external-calendar entitlement', async () => {
        mocks.entitled.value = false;

        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(403);
        expect(mocks.issue).not.toHaveBeenCalled();
    });

    it('refuses to issue without coverage even when the entitlement snapshot grants access', async () => {
        mocks.hasCoverage.value = false;

        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(mocks.issue).not.toHaveBeenCalled();
    });

    it("answers 404 when the listing is not the caller's", async () => {
        const res = await buildApp(foreign).request(url, { method: 'POST' });

        expect(res.status).toBe(404);
        expect(mocks.issue).not.toHaveBeenCalled();
    });

    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.PURGED
    ])('refuses to issue for a %s listing', async (publicationStatus) => {
        mocks.readAccommodation.mockResolvedValue({
            id: ACCOMMODATION_ID,
            ownerId: OWNER_ID,
            publicationStatus
        });

        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(404);
        expect(mocks.issue).not.toHaveBeenCalled();
    });
});

describe('GET /:id/calendar-sync/export', () => {
    it('returns the status without any URL or token, even after a downgrade', async () => {
        mocks.entitled.value = false;
        mocks.getState.mockResolvedValue({
            active: true,
            issuedAt: new Date('2026-12-06T10:00:00.000Z'),
            rotatedAt: new Date('2026-12-06T10:00:00.000Z')
        });

        const res = await buildApp(owner).request(url);

        expect(res.status).toBe(200);
        expect(mocks.getState).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            ownerId: OWNER_ID
        });
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        const body = await res.json();
        expect(body.data.active).toBe(true);
        expect(JSON.stringify(body)).not.toContain('url');
        expect(JSON.stringify(body)).not.toContain(TOKEN);
    });

    it('answers 404 for a listing the caller cannot manage', async () => {
        const res = await buildApp(foreign).request(url);

        expect(res.status).toBe(404);
        expect(mocks.getState).not.toHaveBeenCalled();
    });
});

describe('DELETE /:id/calendar-sync/export', () => {
    it('revokes even after the entitlement was lost', async () => {
        mocks.entitled.value = false;
        mocks.hasCoverage.value = false;

        const res = await buildApp(owner).request(url, { method: 'DELETE' });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ revoked: true });
        expect(mocks.revoke).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: null
        });
    });

    it('is idempotent: revoking again answers revoked false', async () => {
        mocks.revoke.mockResolvedValue({ revoked: false });

        const res = await buildApp(owner).request(url, { method: 'DELETE' });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ revoked: false });
    });

    it('answers 404 for a foreign listing without revoking anything', async () => {
        const res = await buildApp(foreign).request(url, { method: 'DELETE' });

        expect(res.status).toBe(404);
        expect(mocks.revoke).not.toHaveBeenCalled();
    });
});

describe('a complex or hotel (HOS-4089)', () => {
    const complex = {
        id: ACCOMMODATION_ID,
        ownerId: OWNER_ID,
        family: 'COMPLEX',
        publicationStatus: PublicationStatusEnum.PUBLISHED
    };
    const noServiceRan = () => {
        for (const spy of [mocks.getState, mocks.issue, mocks.revoke]) {
            expect(spy).not.toHaveBeenCalled();
        }
    };

    it.each(['GET', 'POST', 'DELETE'])('%s answers 422: say which unit', async (method) => {
        mocks.readAccommodation.mockResolvedValue(complex);

        const res = await buildApp(owner).request(url, { method });

        expect(res.status).toBe(422);
        expect((await res.json()).error.code).toBe(ServiceErrorCode.UNIT_REQUIRED);
        noServiceRan();
    });

    it.each(['GET', 'POST', 'DELETE'])('%s answers 404 to a stranger, not 422', async (method) => {
        mocks.readAccommodation.mockResolvedValue(complex);

        expect((await buildApp(foreign).request(url, { method })).status).toBe(404);
        noServiceRan();
    });

    it('an archived one answers 404 before 422', async () => {
        mocks.readAccommodation.mockResolvedValue({
            ...complex,
            publicationStatus: PublicationStatusEnum.ARCHIVED
        });

        expect((await buildApp(owner).request(url, { method: 'POST' })).status).toBe(404);
    });
});
