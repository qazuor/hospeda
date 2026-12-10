/**
 * Tests for GET /api/v1/protected/search-history
 *
 * Covers auth (401), the entitlement gate (403 ENTITLEMENT_REQUIRED), the plan-limit gate,
 * the plan limit forwarded to the service, the 200 shape and the service-error mapping.
 * The service and the effective-set port are replaced, so no DB is needed.
 */
import { ServiceErrorCode, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    makeEntry,
    serviceError,
    UA_HEADERS,
    userHeaders
} from './search-history-fixtures.js';

const { mockService, effectiveSet } = vi.hoisted(() => ({
    mockService: { list: vi.fn() },
    effectiveSet: vi.fn()
}));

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

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet })
}));

/** Effective set of a tourist with the history entitlement and cap as parameters. */
const touristSet =
    ({ canView = true, max = 5 }: { readonly canView?: boolean; readonly max?: number } = {}) =>
    async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: [
                ...(canView
                    ? [{ key: 'can_view_search_history', value: 1, strategy: 'MAX' as const }]
                    : []),
                { key: 'max_search_history_entries', value: max, strategy: 'MAX' as const }
            ]
        });

describe('GET /api/v1/protected/search-history (list search history)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/search-history';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockService.list.mockReset();
        mockService.list.mockResolvedValue({ data: { items: [], total: 0 } });
        effectiveSet.mockReset();
        effectiveSet.mockImplementation(touristSet());
    });

    it('answers 401 to a guest and never reaches the service', async () => {
        const res = await app.request(base, { method: 'GET', headers: UA_HEADERS });

        expect(res.status).toBe(401);
        expect(mockService.list).not.toHaveBeenCalled();
    });

    it('answers 400 MISSING_REQUIRED_HEADER when user-agent is absent', async () => {
        const res = await app.request(base, {
            method: 'GET',
            headers: { accept: 'application/json' }
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('MISSING_REQUIRED_HEADER');
    });

    it('answers 403 ENTITLEMENT_REQUIRED when the plan lacks can_view_search_history', async () => {
        effectiveSet.mockImplementation(touristSet({ canView: false }));

        const res = await app.request(base, { method: 'GET', headers: userHeaders() });

        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(mockService.list).not.toHaveBeenCalled();
    });

    it('answers 403 LIMIT_REACHED when the plan cap is zero', async () => {
        effectiveSet.mockImplementation(touristSet({ max: 0 }));

        const res = await app.request(base, { method: 'GET', headers: userHeaders() });

        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.LIMIT_REACHED);
        expect(mockService.list).not.toHaveBeenCalled();
    });

    it('answers 200 with the entries and forwards the plan limit to the service', async () => {
        effectiveSet.mockImplementation(touristSet({ max: 5 }));
        mockService.list.mockResolvedValue({ data: { items: [makeEntry()], total: 1 } });

        const res = await app.request(base, { method: 'GET', headers: userHeaders() });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.total).toBe(1);
        expect(body.data.items).toHaveLength(1);
        expect(body.data.items[0]).toMatchObject({ userId: ACTOR_ID, queryText: 'pileta' });
        expect(mockService.list).toHaveBeenCalledOnce();
        expect(mockService.list.mock.calls[0]?.[1]).toEqual({ planLimit: 5 });
    });

    it('maps a service INTERNAL_ERROR to 500 INTERNAL_ERROR', async () => {
        mockService.list.mockResolvedValue(serviceError(ServiceErrorCode.INTERNAL_ERROR));

        const res = await app.request(base, { method: 'GET', headers: userHeaders() });

        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });
});
