/**
 * Route tests for GET /api/v1/public/accommodations/:id/similar
 *
 * The public endpoint that returns accommodations similar to a given one by matching
 * type or destination. The database reads are replaced by the shared stub, so the
 * handler runs end to end. The response-schema leak regression lives in
 * `test/routes/accommodation-similar-schema-enforcement.test.ts`.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimilarDbState } from '../route-db-stubs';

const dbState = vi.hoisted(
    (): SimilarDbState => ({ source: null, rows: [], lastFindManyArgs: null })
);

// Built on the suite-wide `@repo/db` mock (test/setup.ts) so every table the route reads exists.
vi.mock('@repo/db', async () => ({
    ...(await import('../../../helpers/mocks/db-mock')).createDbMock(),
    ...(await import('../route-db-stubs')).createSimilarDbStub(dbState)
}));

// The suite-wide `@repo/service-core` mock loads a different `ServiceError` than the one the
// error mapper checks with `instanceof`; align them (same as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

// The owner-grant projection reads the effective set (database); it is covered by its own suite.
vi.mock('../../../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodations: async ({ listings }: { listings: readonly unknown[] }) => listings
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/accommodations';
const VALID_UUID = '123e4567-e89b-42d3-a456-426614174000';
const DESTINATION_ID = '123e4567-e89b-42d3-a456-426614174001';
const SIMILAR_ID = '123e4567-e89b-42d3-a456-426614174002';
const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

const SIMILAR_ROW = {
    id: SIMILAR_ID,
    slug: 'similar-cabin',
    name: 'Similar Cabin',
    type: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description:
        'A longer description that satisfies the minimum length requirement for accommodation.',
    featuredByEntitlement: false,
    destinationId: DESTINATION_ID,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

describe('GET /api/v1/public/accommodations/:id/similar', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        dbState.source = { type: 'CABIN', destinationId: DESTINATION_ID };
        dbState.rows = [SIMILAR_ROW];
        dbState.lastFindManyArgs = null;
    });

    describe('Public access', () => {
        it('should answer 200 without authentication', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/similar`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
        });
    });

    describe('Response behavior', () => {
        it('should return the similar listings as an array', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/similar`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toHaveLength(1);
            expect(body.data[0].id).toBe(SIMILAR_ID);
        });

        it('should return an empty array when nothing is similar', async () => {
            dbState.rows = [];

            const res = await app.request(`${BASE}/${VALID_UUID}/similar`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data).toEqual([]);
        });
    });

    describe('Query parameters', () => {
        it('should pass ?limit=3 to the query', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/similar?limit=3`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            expect(dbState.lastFindManyArgs).toMatchObject({ limit: 3 });
        });
    });

    describe('HTTP method restrictions', () => {
        it('should reject POST requests', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}/similar`, {
                method: 'POST',
                headers: HEADERS
            });

            expect(res.status).toBe(404);
        });
    });
});
