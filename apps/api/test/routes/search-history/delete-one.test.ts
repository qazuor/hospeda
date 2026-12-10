/**
 * Tests for DELETE /api/v1/protected/search-history/:id
 *
 * The service is spied on, so no DB is needed.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { ENTRY_ID, serviceError, UA_HEADERS, userHeaders } from './search-history-fixtures.js';

const { mockService } = vi.hoisted(() => ({ mockService: { deleteOne: vi.fn() } }));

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

describe('DELETE /api/v1/protected/search-history/:id (delete one entry)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/search-history';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockService.deleteOne.mockReset();
    });

    it('answers 401 to a guest and never reaches the service', async () => {
        const deleteOne = mockService.deleteOne;

        const res = await app.request(`${base}/${ENTRY_ID}`, {
            method: 'DELETE',
            headers: UA_HEADERS
        });

        expect(res.status).toBe(401);
        expect(deleteOne).not.toHaveBeenCalled();
    });

    it('answers 200 and passes the path id to the service', async () => {
        const deleteOne = mockService.deleteOne.mockResolvedValue({ data: { deleted: true } });

        const res = await app.request(`${base}/${ENTRY_ID}`, {
            method: 'DELETE',
            headers: userHeaders()
        });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({ deleted: true });
        expect(deleteOne).toHaveBeenCalledOnce();
        expect(deleteOne.mock.calls[0]?.[1]).toEqual({ id: ENTRY_ID });
    });

    it('answers 400 when id is not a valid UUID, before the service', async () => {
        const deleteOne = mockService.deleteOne;

        const res = await app.request(`${base}/not-a-valid-uuid`, {
            method: 'DELETE',
            headers: userHeaders()
        });

        expect(res.status).toBe(400);
        expect(deleteOne).not.toHaveBeenCalled();
    });

    it('answers 404 NOT_FOUND when the entry does not exist', async () => {
        mockService.deleteOne.mockResolvedValue(serviceError(ServiceErrorCode.NOT_FOUND) as never);

        const res = await app.request(`${base}/${ENTRY_ID}`, {
            method: 'DELETE',
            headers: userHeaders()
        });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    // The route only maps what the service returns. Today the service answers FORBIDDEN for
    // an entry owned by someone else, which `error-contract.md` says should be a 404
    // (reported in HOS-2805 T-4.5; the route test pins the mapping, not the policy).
    it('maps a service FORBIDDEN to 403 FORBIDDEN', async () => {
        mockService.deleteOne.mockResolvedValue(serviceError(ServiceErrorCode.FORBIDDEN) as never);

        const res = await app.request(`${base}/${ENTRY_ID}`, {
            method: 'DELETE',
            headers: userHeaders()
        });

        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.FORBIDDEN);
    });
});
