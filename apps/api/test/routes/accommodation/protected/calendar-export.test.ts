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
import { ServiceError } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'Z'.repeat(43);

const mocks = vi.hoisted(() => ({
    assertManage: vi.fn(),
    getState: vi.fn(),
    issue: vi.fn(),
    revoke: vi.fn(),
    entitled: { value: true }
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
                sources: [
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
    return { ...actual, assertOccupancyManageAccess: mocks.assertManage };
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

const STATUS_BY_CODE: Partial<Record<ServiceErrorCode, number>> = {
    [ServiceErrorCode.FORBIDDEN]: 403,
    [ServiceErrorCode.ENTITLEMENT_REQUIRED]: 403,
    [ServiceErrorCode.NOT_FOUND]: 404
};

function buildApp(actor: { id: string; roles: RoleEnum[]; permissions: PermissionEnum[] }) {
    const app = new Hono<AppBindings>();
    app.onError((error, c) => {
        if (error instanceof ServiceError) {
            return c.json(
                { success: false, error: { code: error.code, message: error.message } },
                (STATUS_BY_CODE[error.code] ?? 500) as 403 | 404 | 500
            );
        }
        if (error instanceof HTTPException) return error.getResponse();
        return c.json({ success: false, error: { code: 'INTERNAL_ERROR' } }, 500);
    });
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

beforeEach(() => {
    mocks.entitled.value = true;
    mocks.assertManage.mockResolvedValue({
        id: ACCOMMODATION_ID,
        ownerId: OWNER_ID,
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
            ownerId: OWNER_ID
        });
    });

    it('refuses an owner without the external-calendar entitlement', async () => {
        mocks.entitled.value = false;

        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(403);
        expect(mocks.issue).not.toHaveBeenCalled();
    });

    it("answers 404 when the listing is not the caller's", async () => {
        mocks.assertManage.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
        );

        const res = await buildApp(owner).request(url, { method: 'POST' });

        expect(res.status).toBe(404);
        expect(mocks.issue).not.toHaveBeenCalled();
    });

    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.PURGED
    ])('refuses to issue for a %s listing', async (publicationStatus) => {
        mocks.assertManage.mockResolvedValue({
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
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        const body = await res.json();
        expect(body.data.active).toBe(true);
        expect(JSON.stringify(body)).not.toContain('url');
        expect(JSON.stringify(body)).not.toContain(TOKEN);
    });

    it('answers 404 for a listing the caller cannot manage', async () => {
        mocks.assertManage.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
        );

        const res = await buildApp(owner).request(url);

        expect(res.status).toBe(404);
        expect(mocks.getState).not.toHaveBeenCalled();
    });
});

describe('DELETE /:id/calendar-sync/export', () => {
    it('revokes even after the entitlement was lost', async () => {
        mocks.entitled.value = false;

        const res = await buildApp(owner).request(url, { method: 'DELETE' });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ revoked: true });
        expect(mocks.revoke).toHaveBeenCalledWith({ accommodationId: ACCOMMODATION_ID });
    });

    it('is idempotent: revoking again answers revoked false', async () => {
        mocks.revoke.mockResolvedValue({ revoked: false });

        const res = await buildApp(owner).request(url, { method: 'DELETE' });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ revoked: false });
    });

    it('answers 404 for a foreign listing without revoking anything', async () => {
        mocks.assertManage.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found')
        );

        const res = await buildApp(owner).request(url, { method: 'DELETE' });

        expect(res.status).toBe(404);
        expect(mocks.revoke).not.toHaveBeenCalled();
    });
});
