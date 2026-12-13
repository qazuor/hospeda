/**
 * Tests for PATCH /api/v1/protected/search-history/preferences
 *
 * The user service is spied on, so no DB is needed.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { JSON_HEADERS, serviceError, userHeaders } from './search-history-fixtures.js';

const { mockService } = vi.hoisted(() => ({
    mockService: { patchSearchHistoryPreferences: vi.fn() }
}));

// The user service is replaced so no DB is needed. `ServiceError` is aligned with the copy
// the error mapper checks (see the note in ai/chat-route.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    UserService: vi.fn().mockImplementation(function () {
        return mockService;
    })
}));

describe('PATCH /api/v1/protected/search-history/preferences (toggle opt-out)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/search-history/preferences';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockService.patchSearchHistoryPreferences.mockReset();
    });

    const patch = (headers: Record<string, string>, payload: unknown) =>
        app.request(base, { method: 'PATCH', headers, body: JSON.stringify(payload) });

    it('answers 401 to a guest and never reaches the service', async () => {
        const spy = mockService.patchSearchHistoryPreferences;

        const res = await patch(JSON_HEADERS, { enabled: true });

        expect(res.status).toBe(401);
        expect(spy).not.toHaveBeenCalled();
    });

    it.each([
        true,
        false
    ])('answers 200 and forwards enabled=%s to the service', async (enabled) => {
        const spy = mockService.patchSearchHistoryPreferences.mockResolvedValue({
            data: { success: true }
        });

        const res = await patch(userHeaders({ json: true }), { enabled });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({ success: true });
        expect(spy).toHaveBeenCalledOnce();
        expect(spy.mock.calls[0]?.[1]).toEqual({ enabled });
    });

    it('answers 400 when the body is missing the enabled field', async () => {
        const spy = mockService.patchSearchHistoryPreferences;

        const res = await patch(userHeaders({ json: true }), {});

        expect(res.status).toBe(400);
        expect(spy).not.toHaveBeenCalled();
    });

    it('answers 400 when enabled is not a boolean', async () => {
        const spy = mockService.patchSearchHistoryPreferences;

        const res = await patch(userHeaders({ json: true }), { enabled: 'yes' });

        expect(res.status).toBe(400);
        expect(spy).not.toHaveBeenCalled();
    });

    it('maps a service NOT_FOUND to 404 NOT_FOUND', async () => {
        mockService.patchSearchHistoryPreferences.mockResolvedValue(
            serviceError(ServiceErrorCode.NOT_FOUND) as never
        );

        const res = await patch(userHeaders({ json: true }), { enabled: true });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});
