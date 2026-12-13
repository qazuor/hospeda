/**
 * Tests for DELETE /api/v1/protected/search-history (clear all)
 *
 * The service is spied on, so no DB is needed. Plan gating is not part of this route
 * (it has no entitlement gate); ownership is enforced inside the service.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { serviceError, UA_HEADERS, userHeaders } from './search-history-fixtures.js';

const { mockService } = vi.hoisted(() => ({ mockService: { clearAll: vi.fn() } }));

// The service is replaced so no DB is needed. `ServiceError` is aligned with the copy the
// error mapper checks: in the unit vitest config `@repo/service-core` and
// `@repo/service-core/types` load two copies, and a refusal thrown by the route would
// otherwise fail `instanceof` and map to 500 (same alignment as ai/chat-route.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    SearchHistoryService: vi.fn().mockImplementation(function () {
        return mockService;
    })
}));

describe('DELETE /api/v1/protected/search-history (clear all entries)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/search-history';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockService.clearAll.mockReset();
    });

    it('answers 401 to a guest and never reaches the service', async () => {
        const clearAll = mockService.clearAll;

        const res = await app.request(base, { method: 'DELETE', headers: UA_HEADERS });

        expect(res.status).toBe(401);
        expect(clearAll).not.toHaveBeenCalled();
    });

    it('answers 400 MISSING_REQUIRED_HEADER when user-agent is absent', async () => {
        const res = await app.request(base, {
            method: 'DELETE',
            headers: { accept: 'application/json' }
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('MISSING_REQUIRED_HEADER');
    });

    it('answers 200 with the deleted count for the authenticated actor', async () => {
        const clearAll = mockService.clearAll.mockResolvedValue({ data: { deleted: 4 } });

        const res = await app.request(base, { method: 'DELETE', headers: userHeaders() });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data).toEqual({ deleted: 4 });
        expect(clearAll).toHaveBeenCalledOnce();
    });

    it('maps a service INTERNAL_ERROR to 500 INTERNAL_ERROR', async () => {
        mockService.clearAll.mockResolvedValue(
            serviceError(ServiceErrorCode.INTERNAL_ERROR) as never
        );

        const res = await app.request(base, { method: 'DELETE', headers: userHeaders() });

        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });
});
