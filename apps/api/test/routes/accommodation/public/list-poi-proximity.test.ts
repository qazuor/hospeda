/**
 * Tests for the "near POI" proximity-search wiring on
 * GET /api/v1/public/accommodations (HOS-113 T-035).
 *
 * The route is a thin wrapper: `AccommodationSearchHttpSchema` (T-031)
 * already carries `poiId`/`poiSlug`, and `httpToDomainAccommodationSearch`
 * already maps them through — no route-layer code change was required
 * beyond the schema wiring landed in T-031. This file verifies the query
 * params reach the route without a schema-validation rejection and that the
 * poiId+poiSlug mutual-exclusion 400 (T-034, enforced in
 * `AccommodationService._beforeSearch`, which runs before any DB access) is
 * observable end-to-end even without a live database in the unit test
 * environment.
 *
 * Full distance-ranking assertions against real seeded data are covered by
 * the HOS-113 T-036 integration test (real DB, service-layer).
 *
 * Note: the quick-amenity catalog lookup (`resolveQuickAmenityFlags`) is mocked and the real
 * `AccommodationService` is used, so `_beforeSearch` runs: the poiId+poiSlug 400 and the
 * unresolvable-POI 404 (the mocked database holds no POIs) are observable without a database.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

// The real `AccommodationService` (whose `_beforeSearch` rejects the poiId+poiSlug combination
// before any database access) instead of the suite-wide mock, and no amenity catalog lookup.
vi.mock('@repo/service-core', async (importOriginal) => importOriginal());
vi.mock('../../../../src/routes/accommodation/public/quick-amenity-resolver', () => ({
    resolveQuickAmenityFlags: vi.fn().mockResolvedValue([])
}));

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/accommodations';

describe('GET /api/v1/public/accommodations — poiId/poiSlug wiring (HOS-113 T-035)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    it('passes a poiSlug query param through the schema (unknown POI answers 404)', async () => {
        const res = await app.request(`${BASE}?poiSlug=autodromo-cdu`, {
            method: 'GET',
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
        // The param passed the HTTP schema; the service then finds no such POI in the
        // (empty) catalog and answers 404 NOT_FOUND (accommodation.service.ts `_beforeSearch`).
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('passes a valid poiId (UUID) query param through the schema (unknown POI answers 404)', async () => {
        const res = await app.request(`${BASE}?poiId=12345678-1234-4234-8234-123456789012`, {
            method: 'GET',
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('rejects a poiId that is not a valid UUID with a 400 (HTTP schema validation)', async () => {
        const res = await app.request(`${BASE}?poiId=not-a-uuid`, {
            method: 'GET',
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });
        expect(res.status).toBe(400);
    });

    it('rejects poiId and poiSlug supplied together with a 400 VALIDATION_ERROR from the service', async () => {
        const res = await app.request(
            `${BASE}?poiId=12345678-1234-4234-8234-123456789012&poiSlug=autodromo-cdu`,
            {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            }
        );
        // Both params pass the HTTP schema; AccommodationService._beforeSearch rejects
        // the combination with a 400 VALIDATION_ERROR before any database access.
        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('coexists with the existing latitude/longitude/radius params (unknown POI answers 404)', async () => {
        const res = await app.request(
            `${BASE}?poiSlug=autodromo-cdu&latitude=-32.4825&longitude=-58.2372&radius=10`,
            {
                method: 'GET',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            }
        );
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });
});
