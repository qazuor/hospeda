/**
 * Tests for the admin accommodation detail + FAQs sub-tab route gates (SPEC-169 T-009).
 *
 * After SPEC-169 these routes no longer declare ACCOMMODATION_VIEW_ALL: the gate only requires
 * admin access, and the entity-specific permission (VIEW_ALL OR VIEW_OWN) + owner-scoping are
 * enforced in the service via adminGetById / adminGetFaqs → checkCanAdminView. So a VIEW_OWN-only
 * host must pass the middleware gate (it previously got 403 there).
 *
 * NOTE: route-level tests mock the service (see test/setup.ts), so the owner-scoping result
 * (own → 200, others → NOT_FOUND) is covered by the service unit tests
 * (accommodation.adminGetById.test.ts). This file asserts the MIDDLEWARE gate only.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const { mockAdminGetById, mockAdminGetFaqs } = vi.hoisted(() => ({
    mockAdminGetById: vi.fn(),
    mockAdminGetFaqs: vi.fn()
}));

// The suite-wide `AccommodationService` mock has no `adminGetById` / `adminGetFaqs`, and its
// `ServiceError` differs from the one the error mapper checks with `instanceof`; align both
// (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AccommodationService: vi.fn().mockImplementation(function () {
        return { adminGetById: mockAdminGetById, adminGetFaqs: mockAdminGetFaqs };
    })
}));

describe('Admin accommodation detail/FAQs route gates (SPEC-169)', () => {
    let app: AppOpenAPI;
    const ACC_ID = '33333333-3333-4333-8333-333333333333';
    const detailPath = `/api/v1/admin/accommodations/${ACC_ID}`;
    const faqsPath = `/api/v1/admin/accommodations/${ACC_ID}/faqs`;

    const MOCK_USER_ID = '11111111-1111-4111-8111-111111111111';

    const hostViewOwnHeaders = {
        'x-mock-actor-id': MOCK_USER_ID,
        'x-mock-actor-role': 'HOST',
        'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin', 'accommodation.viewOwn'])
    };
    const adminViewAllHeaders = {
        'x-mock-actor-id': MOCK_USER_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin', 'accommodation.viewAll'])
    };

    const request = (path: string, headers: Record<string, string> = {}) =>
        app.request(path, {
            method: 'GET',
            headers: { 'user-agent': 'vitest', accept: 'application/json', ...headers }
        });

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        // No row for the id: the handler answers `null` without loading amenities (database).
        mockAdminGetById.mockResolvedValue({ data: undefined, error: undefined });
        mockAdminGetFaqs.mockResolvedValue({ data: { faqs: [] }, error: undefined });
    });

    it('detail: 401 without auth', async () => {
        const res = await request(detailPath);
        expect(res.status).toBe(401);
    });

    it('detail: VIEW_OWN host passes the gate and reaches the service', async () => {
        const res = await request(detailPath, hostViewOwnHeaders);
        expect(res.status).toBe(200);
        expect(mockAdminGetById).toHaveBeenCalledTimes(1);
    });

    it('detail: a service NOT_FOUND (a row the host does not own) answers 404, never 403', async () => {
        mockAdminGetById.mockResolvedValue({
            data: undefined,
            error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
        });
        const res = await request(detailPath, hostViewOwnHeaders);
        expect(res.status).toBe(404);
    });

    it('detail: VIEW_ALL staff passes the gate and answers 200', async () => {
        const res = await request(detailPath, adminViewAllHeaders);
        expect(res.status).toBe(200);
    });

    it('faqs sub-tab: VIEW_OWN host passes the gate and reaches the service', async () => {
        const res = await request(faqsPath, hostViewOwnHeaders);
        expect(res.status).toBe(200);
        expect(mockAdminGetFaqs).toHaveBeenCalledTimes(1);
    });

    it('faqs sub-tab: VIEW_ALL staff passes the gate and answers 200', async () => {
        const res = await request(faqsPath, adminViewAllHeaders);
        expect(res.status).toBe(200);
    });
});
