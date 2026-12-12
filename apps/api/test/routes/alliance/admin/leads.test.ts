/**
 * Tests for admin alliance leads endpoints (HOS-277 §6.3)
 *
 * Covers:
 * - GET  /api/v1/admin/alliance/leads                  (list, requires ALLIANCE_LEAD_VIEW_ALL)
 * - POST /api/v1/admin/alliance/leads/:id/mark-handled  (mark-handled, requires ALLIANCE_LEAD_MANAGE)
 *
 * Permission checks are enforced by the service layer; the route factory adds
 * the admin-panel-access gate. These tests verify the permission-gate contract:
 * actors without the required permission must receive 403 (or 401 for guests).
 */

import { PermissionEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListForAdmin, mockMarkHandled } = vi.hoisted(() => ({
    mockListForAdmin: vi.fn(),
    mockMarkHandled: vi.fn()
}));

// The routes build their own `AllianceLeadService`; this stand-in answers the two calls under test.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AllianceLeadService: class {
        listForAdmin = mockListForAdmin;
        markHandled = mockMarkHandled;
    }
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const LIST_BASE = '/api/v1/admin/alliance/leads';
const HANDLE_URL = '/api/v1/admin/alliance/leads/11111111-1111-4111-b111-111111111111/mark-handled';

// ---------------------------------------------------------------------------
// Mock actor header helpers
// ---------------------------------------------------------------------------

const MOCK_ACTOR_ID = '22222222-2222-4222-a222-222222222222';
const LEAD_ID = '11111111-1111-4111-b111-111111111111';

/** A lead row that satisfies `AllianceLeadWithProvisioningSchema`. */
const LEAD = {
    id: LEAD_ID,
    kind: 'partner',
    contactName: 'Juan Perez',
    email: 'juan@example.com',
    phone: null,
    message: 'Quiero sumar mi agencia de turismo al programa.',
    status: 'approved',
    adminNote: null,
    applicantUserId: null,
    claimExpiresAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    createdById: null,
    updatedById: null,
    deletedAt: null,
    deletedById: null
};

/** Build mock-actor headers for a SUPER_ADMIN with the given permissions */
function adminHeaders(permissions: PermissionEnum[]): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        authorization: 'Bearer test-token',
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': 'SUPER_ADMIN',
        'x-mock-actor-permissions': JSON.stringify(permissions)
    };
}

/** Headers for a plain USER without any admin permissions */
function userHeaders(): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        authorization: 'Bearer test-token',
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': 'USER',
        'x-mock-actor-permissions': JSON.stringify([])
    };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Admin alliance leads endpoints (HOS-277)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockListForAdmin.mockReset();
        mockMarkHandled.mockReset();
        mockListForAdmin.mockResolvedValue({ data: { items: [LEAD], total: 1 } });
        mockMarkHandled.mockResolvedValue({ data: LEAD });
    });

    // ── GET /admin/alliance/leads ──────────────────────────────────────────

    describe('GET /api/v1/admin/alliance/leads', () => {
        describe('Route Registration', () => {
            it('answers 200 with the paginated leads', async () => {
                const res = await app.request(LIST_BASE, {
                    method: 'GET',
                    headers: adminHeaders([
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL
                    ])
                });
                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.data.items).toHaveLength(1);
                expect(body.data.items[0].id).toBe(LEAD_ID);
                expect(body.data.pagination.total).toBe(1);
            });
        });

        describe('Permission gate', () => {
            it('returns 401 for unauthenticated (no auth header)', async () => {
                const res = await app.request(LIST_BASE, {
                    method: 'GET',
                    headers: { 'user-agent': 'vitest' }
                });
                expect(res.status).toBe(401);
                expect(mockListForAdmin).not.toHaveBeenCalled();
            });

            it('returns 403 for authenticated user without admin-panel access', async () => {
                const res = await app.request(LIST_BASE, {
                    method: 'GET',
                    headers: userHeaders()
                });
                expect(res.status).toBe(403);
                expect(mockListForAdmin).not.toHaveBeenCalled();
                const body = (await res.json()) as { error?: { code?: string } };
                expect(body.error?.code).not.toBe('PASSWORD_CHANGE_REQUIRED');
            });

            it('returns 403 for an admin-panel actor without ALLIANCE_LEAD_VIEW_ALL', async () => {
                const res = await app.request(LIST_BASE, {
                    method: 'GET',
                    headers: adminHeaders([PermissionEnum.ACCESS_PANEL_ADMIN])
                });
                expect(res.status).toBe(403);
                expect(mockListForAdmin).not.toHaveBeenCalled();
            });

            it('allows an actor with ALLIANCE_LEAD_VIEW_ALL + admin access', async () => {
                const res = await app.request(LIST_BASE, {
                    method: 'GET',
                    headers: adminHeaders([
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL
                    ])
                });
                expect(res.status).toBe(200);
                expect(mockListForAdmin).toHaveBeenCalledOnce();
            });
        });

        describe('Filtering', () => {
            it('accepts kind + status query params without a route error', async () => {
                const res = await app.request(`${LIST_BASE}?kind=sponsor&status=pending`, {
                    method: 'GET',
                    headers: adminHeaders([
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL
                    ])
                });
                expect(res.status).toBe(200);
                expect(mockListForAdmin.mock.calls[0]?.[0].query).toMatchObject({
                    kind: 'sponsor',
                    status: 'pending'
                });
            });
        });
    });

    // ── POST /admin/alliance/leads/:id/mark-handled ────────────────────────

    describe('POST /api/v1/admin/alliance/leads/:id/mark-handled', () => {
        describe('Route Registration', () => {
            it('answers 201 with the handled lead (POST via the admin factory)', async () => {
                const res = await app.request(HANDLE_URL, {
                    method: 'POST',
                    headers: {
                        ...adminHeaders([
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.ALLIANCE_LEAD_MANAGE
                        ]),
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'approved' })
                });
                expect(res.status).toBe(201);
                const body = await res.json();
                expect(body.data.id).toBe(LEAD_ID);
                expect(mockMarkHandled).toHaveBeenCalledOnce();
            });
        });

        describe('Permission gate', () => {
            it('returns 401 for unauthenticated', async () => {
                const res = await app.request(HANDLE_URL, {
                    method: 'POST',
                    headers: {
                        'user-agent': 'vitest',
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'approved' })
                });
                expect(res.status).toBe(401);
                expect(mockMarkHandled).not.toHaveBeenCalled();
            });

            it('returns 403 for user without ALLIANCE_LEAD_MANAGE', async () => {
                const res = await app.request(HANDLE_URL, {
                    method: 'POST',
                    headers: {
                        ...adminHeaders([PermissionEnum.ACCESS_PANEL_ADMIN]),
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'approved' })
                });
                expect(res.status).toBe(403);
                expect(mockMarkHandled).not.toHaveBeenCalled();
            });

            it('answers 404 when the service reports the lead missing', async () => {
                mockMarkHandled.mockResolvedValue({
                    error: { code: 'NOT_FOUND', message: 'Lead not found' }
                });
                const res = await app.request(HANDLE_URL, {
                    method: 'POST',
                    headers: {
                        ...adminHeaders([
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.ALLIANCE_LEAD_MANAGE
                        ]),
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'rejected', adminNote: 'Test rejection' })
                });
                expect(res.status).toBe(404);
                const body = (await res.json()) as { error?: { code?: string } };
                expect(body.error?.code).toBe('NOT_FOUND');
            });
        });

        describe('Validation', () => {
            it('rejects invalid status value', async () => {
                const res = await app.request(HANDLE_URL, {
                    method: 'POST',
                    headers: {
                        ...adminHeaders([
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.ALLIANCE_LEAD_MANAGE
                        ]),
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'pending' })
                });
                // 'pending' is not an allowed value for mark-handled
                expect(res.status).toBe(400);
                expect(mockMarkHandled).not.toHaveBeenCalled();
            });

            it('rejects non-UUID lead id in URL', async () => {
                const badUrl = '/api/v1/admin/alliance/leads/not-a-uuid/mark-handled';
                const res = await app.request(badUrl, {
                    method: 'POST',
                    headers: {
                        ...adminHeaders([
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.ALLIANCE_LEAD_MANAGE
                        ]),
                        'content-type': 'application/json'
                    },
                    body: JSON.stringify({ status: 'approved' })
                });
                expect(res.status).toBe(400);
                expect(mockMarkHandled).not.toHaveBeenCalled();
            });
        });
    });
});
