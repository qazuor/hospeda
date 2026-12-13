/**
 * Regression tests for SPEC-210 PR1 — accommodation similar route schema enforcement.
 *
 * Verifies that the `GET /api/v1/public/accommodations/:id/similar` route
 * serializes responses through `AccommodationPublicSchema` and NEVER leaks
 * internal-only fields such as `createdById`, `updatedById`, `deletedAt`,
 * `deletedById`, `adminInfo`, `publicationStatus`, `lastWarnedAt`, `translationMeta`.
 *
 * Before SPEC-210 the route used `z.array(z.record(z.string(), z.unknown()))`,
 * a full passthrough that relied solely on a data-level strip in the handler.
 * The fix wires `z.array(AccommodationPublicSchema)` so schema enforcement is
 * the primary protection layer (the data-level strip remains as defense-in-depth).
 *
 * Endpoint: GET /api/v1/public/accommodations/{id}/similar
 */

import { AccommodationPublicSchema } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimilarDbState } from './accommodation/route-db-stubs';

const dbState = vi.hoisted(
    (): SimilarDbState => ({ source: null, rows: [], lastFindManyArgs: null })
);

// Built on the suite-wide `@repo/db` mock (test/setup.ts) so every table the route reads exists.
vi.mock('@repo/db', async () => ({
    ...(await import('../helpers/mocks/db-mock')).createDbMock(),
    ...(await import('./accommodation/route-db-stubs')).createSimilarDbStub(dbState)
}));

// Test-environment alignment: the suite-wide `@repo/service-core` mock loads a different
// `ServiceError` than the one the error mapper checks with `instanceof`, so a refusal thrown
// inside the handler would map to 500. This is the same alignment `routes/ai/chat-route.test.ts` uses.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

// The owner-grant projection reads the effective set (database); it is covered by its own suite.
vi.mock('../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodations: async ({ listings }: { listings: readonly unknown[] }) => listings
}));

import { initApp } from '../../src/app.js';
import { clearCache } from '../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../src/types.js';

const SOURCE_ID = '123e4567-e89b-42d3-a456-426614174000';
const SIMILAR_ID = '123e4567-e89b-42d3-a456-426614174002';
const DESTINATION_ID = '123e4567-e89b-42d3-a456-426614174001';

const FORBIDDEN_FIELDS = [
    'createdById',
    'updatedById',
    'deletedAt',
    'deletedById',
    'adminInfo',
    'publicationStatus',
    'lastWarnedAt',
    'translationMeta'
] as const;

/** A DB row that carries every internal-only field next to the public card fields. */
const LEAKY_ROW = {
    id: SIMILAR_ID,
    slug: 'similar-test',
    name: 'Similar Test',
    type: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description:
        'A longer description that satisfies the minimum length requirement for accommodation.',
    featuredByEntitlement: false,
    destinationId: DESTINATION_ID,
    createdById: SIMILAR_ID,
    updatedById: SIMILAR_ID,
    deletedAt: null,
    deletedById: SIMILAR_ID,
    adminInfo: { notes: 'Private note', favorite: false },
    publicationStatus: 'PUBLISHED',
    lastWarnedAt: new Date('2026-01-01T00:00:00.000Z'),
    translationMeta: { es: { name: { status: 'approved' } } },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

describe('GET /api/v1/public/accommodations/:id/similar — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = `/api/v1/public/accommodations/${SOURCE_ID}/similar`;
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        dbState.source = { type: 'CABIN', destinationId: DESTINATION_ID };
        dbState.rows = [LEAKY_ROW];
        dbState.lastFindManyArgs = null;
    });

    describe('Public Access', () => {
        it('should answer 200 without authentication', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            expect(dbState.lastFindManyArgs).not.toBeNull();
        });

        it('should answer 404 NOT_FOUND when the source listing is not published or does not exist', async () => {
            dbState.source = null;

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
            expect(dbState.lastFindManyArgs).toBeNull();
        });
    });

    describe('Field-level leak regression (SPEC-210)', () => {
        /**
         * REGRESSION: the route used `z.array(z.record(z.string(), z.unknown()))`, a full
         * passthrough that relied solely on a data-level strip in the handler. The schema
         * is now the primary protection layer.
         */
        it('should NOT leak internal-only fields in any similar accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            const items: Record<string, unknown>[] = body.data;
            expect(items).toHaveLength(1);
            for (const field of FORBIDDEN_FIELDS) {
                expect(items[0], `field '${field}' must not be present`).not.toHaveProperty(field);
            }
        });

        it('should include the public card fields in each similar accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data[0]).toMatchObject({
                id: SIMILAR_ID,
                slug: 'similar-test',
                name: 'Similar Test'
            });
        });
    });

    describe('Schema unit tests — always run (no DB required)', () => {
        /**
         * These tests call AccommodationPublicSchema.safeParse() directly.
         * They ALWAYS run regardless of DB availability or HTTP response status,
         * ensuring that a schema revert would be caught even in the DB-less CI env.
         *
         * UUID note: AccommodationIdSchema enforces RFC 4122 variant + version pattern.
         * Use well-formed v4 UUIDs — all-zero UUIDs with non-zero last segments fail.
         */
        // Well-formed v4 UUIDs safe for use in schema unit tests
        const TEST_UUID = '123e4567-e89b-12d3-a456-426614174000';
        const TEST_UUID_2 = '123e4567-e89b-12d3-a456-426614174001';

        it('AccommodationPublicSchema.safeParse() strips createdById, updatedById, deletedAt, deletedById', () => {
            const raw = {
                id: TEST_UUID,
                slug: 'similar-test',
                name: 'Similar Test',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
                // Internal audit fields
                createdById: TEST_UUID,
                updatedById: TEST_UUID,
                deletedAt: new Date(),
                deletedById: TEST_UUID,
                createdAt: new Date(),
                updatedAt: new Date()
            };

            const result = AccommodationPublicSchema.safeParse(raw);
            expect(result.success).toBe(true);
            if (result.success) {
                const data = result.data as Record<string, unknown>;
                expect(data).not.toHaveProperty('createdById');
                expect(data).not.toHaveProperty('updatedById');
                expect(data).not.toHaveProperty('deletedAt');
                expect(data).not.toHaveProperty('deletedById');
            }
        });

        it('AccommodationPublicSchema.safeParse() strips adminInfo, publicationStatus, lastWarnedAt, translationMeta', () => {
            const raw = {
                id: TEST_UUID,
                slug: 'similar-test',
                name: 'Similar Test',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
                // Admin-only internal fields
                adminInfo: { notes: 'Private note', favorite: false },
                publicationStatus: 'MODERATED',
                lastWarnedAt: new Date(),
                translationMeta: { es: { name: { status: 'approved' } } }
            };

            const result = AccommodationPublicSchema.safeParse(raw);
            expect(result.success).toBe(true);
            if (result.success) {
                const data = result.data as Record<string, unknown>;
                expect(data).not.toHaveProperty('adminInfo');
                expect(data).not.toHaveProperty('publicationStatus');
                expect(data).not.toHaveProperty('lastWarnedAt');
                expect(data).not.toHaveProperty('translationMeta');
            }
        });
    });

    describe('Query Parameter — limit', () => {
        it('should accept a valid limit and pass it to the query', async () => {
            const res = await app.request(`${base}?limit=4`, { method: 'GET', headers });

            expect(res.status).toBe(200);
            expect(dbState.lastFindManyArgs).toMatchObject({ limit: 4 });
        });

        it('should reject limit values above 12 with 400', async () => {
            const res = await app.request(`${base}?limit=100`, { method: 'GET', headers });

            expect(res.status).toBe(400);
            expect(dbState.lastFindManyArgs).toBeNull();
        });
    });
});
