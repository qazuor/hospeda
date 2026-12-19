/**
 * HOS-3154: `GET /api/v1/public/accommodations?ancestorId=` and
 * `GET /api/v1/public/events?ancestorId=` must accept the subtree filter and
 * hand it to the service. Before the fix the public query validation is strict,
 * so the param was an unknown key and the request answered 400; a department
 * page could not list its cities' accommodations or events.
 *
 * Boots the real app (real routes, real query validation) and replaces only the
 * two services, recording what each route forwards.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAccommodationSearch, mockEventSearch } = vi.hoisted(() => ({
    mockAccommodationSearch: vi.fn(),
    mockEventSearch: vi.fn()
}));

// `ServiceError` alignment: the error mapper checks `instanceof` against the
// class in `@repo/service-core/types` (see `routes/event/public/destinationId-filter.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AccommodationService: class {
        search = mockAccommodationSearch;
    },
    SearchHistoryService: class {
        record = vi.fn().mockResolvedValue(undefined);
    },
    EventService: class {
        search = mockEventSearch;
    }
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const ANCESTOR_ID = '15a0810c-de18-5688-b2e7-43b8b5af4116';
const DESTINATION_ID = '25a0810c-de18-5688-b2e7-43b8b5af4117';
const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

describe('public listings — ancestorId filter (HOS-3154)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        mockAccommodationSearch.mockReset();
        mockAccommodationSearch.mockResolvedValue({ data: { items: [], total: 0 } });
        mockEventSearch.mockReset();
        mockEventSearch.mockResolvedValue({ data: { items: [], total: 0 } });
    });

    describe('GET /api/v1/public/accommodations', () => {
        const BASE = '/api/v1/public/accommodations';

        it('accepts ?ancestorId= and forwards it, with destinationId, to the service', async () => {
            // Act
            const res = await app.request(
                `${BASE}?ancestorId=${ANCESTOR_ID}&destinationId=${DESTINATION_ID}&pageSize=3`,
                { method: 'GET', headers: HEADERS }
            );

            // Assert
            expect(res.status).toBe(200);
            expect(mockAccommodationSearch).toHaveBeenCalledTimes(1);
            const input = mockAccommodationSearch.mock.calls[0]?.[1] as Record<string, unknown>;
            expect(input.ancestorId).toBe(ANCESTOR_ID);
            expect(input.destinationId).toBe(DESTINATION_ID);
        });

        it('answers 400 for a non-UUID ancestorId without reaching the service', async () => {
            // Act
            const res = await app.request(`${BASE}?ancestorId=departamento-federacion`, {
                method: 'GET',
                headers: HEADERS
            });

            // Assert
            expect(res.status).toBe(400);
            expect(mockAccommodationSearch).not.toHaveBeenCalled();
        });

        it('does not invent an ancestorId when the query omits it', async () => {
            // Act
            const res = await app.request(BASE, { method: 'GET', headers: HEADERS });

            // Assert
            expect(res.status).toBe(200);
            const input = mockAccommodationSearch.mock.calls[0]?.[1] as Record<string, unknown>;
            expect(input.ancestorId).toBeUndefined();
        });
    });

    describe('GET /api/v1/public/events', () => {
        const BASE = '/api/v1/public/events';

        it('accepts ?ancestorId= and forwards it, with destinationId, to the service', async () => {
            // Act
            const res = await app.request(
                `${BASE}?ancestorId=${ANCESTOR_ID}&destinationId=${DESTINATION_ID}&pageSize=3`,
                { method: 'GET', headers: HEADERS }
            );

            // Assert
            expect(res.status).toBe(200);
            expect(mockEventSearch).toHaveBeenCalledTimes(1);
            expect(mockEventSearch.mock.calls[0]?.[1]).toMatchObject({
                ancestorId: ANCESTOR_ID,
                destinationId: DESTINATION_ID
            });
        });

        it('answers 400 for a non-UUID ancestorId without reaching the service', async () => {
            // Act
            const res = await app.request(`${BASE}?ancestorId=departamento-federacion`, {
                method: 'GET',
                headers: HEADERS
            });

            // Assert
            expect(res.status).toBe(400);
            expect(mockEventSearch).not.toHaveBeenCalled();
        });
    });
});
