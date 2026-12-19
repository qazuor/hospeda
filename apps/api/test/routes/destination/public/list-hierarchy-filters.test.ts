/**
 * HOS-3154 regression: `GET /api/v1/public/destinations?ancestorId=...` must
 * reach `DestinationService.search`. The route used to drop `ancestorId`
 * (and `parentDestinationId` / `level`) in `httpToDomainDestinationSearch`, so
 * the department filter silently returned every destination.
 *
 * Mounts the real route and mocks only the service and actor resolution.
 */

import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const mockSearch = vi.fn();
const mockGetAttractionsMap = vi.fn();

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        DestinationService: vi.fn().mockImplementation(function () {
            return { search: mockSearch, getAttractionsMap: mockGetAttractionsMap };
        }),
        ServiceError: class ServiceError extends Error {
            public readonly code: string;
            constructor(code: string, message: string) {
                super(message);
                this.code = code;
            }
        }
    };
});

vi.mock('../../../../src/utils/actor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../src/utils/actor')>();
    return {
        ...actual,
        getActorFromContext: vi.fn(() => ({
            id: '00000000-0000-4000-8000-000000000000',
            roles: ['GUEST'],
            permissions: []
        }))
    };
});

vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ANCESTOR_ID = '15a0810c-de18-5688-b2e7-43b8b5af4116';
const PARENT_ID = '25a0810c-de18-5688-b2e7-43b8b5af4117';

async function buildApp() {
    vi.resetModules();
    const { publicListDestinationsRoute } = await import(
        '../../../../src/routes/destination/public/list'
    );
    const app = new Hono<AppBindings>();
    app.route('/', publicListDestinationsRoute);
    return app;
}

describe('publicListDestinationsRoute hierarchy filters (HOS-3154)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockSearch.mockResolvedValue({ data: { items: [], total: 0 }, error: null });
        mockGetAttractionsMap.mockResolvedValue(new Map());
    });

    it('forwards ancestorId, destinationType, parentDestinationId and level to the service', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await app.request(
            `/?ancestorId=${ANCESTOR_ID}&destinationType=CITY&parentDestinationId=${PARENT_ID}&level=3&pageSize=100`
        );

        // Assert
        expect(res.status).toBe(200);
        expect(mockSearch).toHaveBeenCalledTimes(1);
        const input = mockSearch.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(input.ancestorId).toBe(ANCESTOR_ID);
        expect(input.destinationType).toBe('CITY');
        expect(input.parentDestinationId).toBe(PARENT_ID);
        expect(input.level).toBe(3);
    });

    it('does not invent an ancestorId when the query omits it', async () => {
        const app = await buildApp();
        const res = await app.request('/?destinationType=CITY');
        expect(res.status).toBe(200);
        const input = mockSearch.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(input.ancestorId).toBeUndefined();
    });
});
