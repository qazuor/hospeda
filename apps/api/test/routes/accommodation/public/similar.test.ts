/**
 * Route tests for GET /api/v1/public/accommodations/:id/similar
 *
 * The public endpoint that returns accommodations similar to a given one by matching
 * type or destination. The database reads are replaced by the shared stub, so the
 * handler runs end to end.
 *
 * HOS-2807 T-6.5 merged `test/routes/accommodation-similar-schema-enforcement.test.ts`
 * (SPEC-210 PR1) into this file: both exercised this route with the same mocks. The
 * cases they shared now run once with the union of their assertions.
 *
 * SPEC-210 PR1: before it, the route used `z.array(z.record(z.string(), z.unknown()))`,
 * a full passthrough that relied solely on a data-level strip in the handler. The fix
 * wires `z.array(AccommodationPublicSchema)`, so schema enforcement is the primary
 * protection layer (the data-level strip remains as defense-in-depth). The route must
 * NEVER leak `createdById`, `updatedById`, `deletedAt`, `deletedById`, `adminInfo`,
 * `publicationStatus`, `lastWarnedAt` or `translationMeta`.
 */

import { AccommodationPublicSchema } from '@repo/schemas';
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
// error mapper checks with `instanceof`, so a refusal thrown inside the handler would map to
// 500; align them (same as `routes/ai/chat-route.test.ts`).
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
const SIMILAR_URL = `${BASE}/${VALID_UUID}/similar`;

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

describe('GET /api/v1/public/accommodations/:id/similar', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        dbState.source = { type: 'CABIN', destinationId: DESTINATION_ID };
        dbState.rows = [LEAKY_ROW];
        dbState.lastFindManyArgs = null;
    });

    const get = (url = SIMILAR_URL) => app.request(url, { method: 'GET', headers: HEADERS });

    describe('Public access', () => {
        it('should answer 200 without authentication', async () => {
            const res = await get();

            expect(res.status).toBe(200);
            expect(dbState.lastFindManyArgs).not.toBeNull();
        });

        it('should answer 404 NOT_FOUND when the source listing is not published or does not exist', async () => {
            dbState.source = null;

            const res = await get();

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
            expect(dbState.lastFindManyArgs).toBeNull();
        });
    });

    describe('Response behavior', () => {
        it('should return the similar listings as an array', async () => {
            const res = await get();

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toHaveLength(1);
            expect(body.data[0].id).toBe(SIMILAR_ID);
        });

        it('should return an empty array when nothing is similar', async () => {
            dbState.rows = [];

            const res = await get();

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data).toEqual([]);
        });
    });

    describe('Field-level leak regression (SPEC-210)', () => {
        it('should NOT leak internal-only fields in any similar accommodation item', async () => {
            const res = await get();

            expect(res.status).toBe(200);
            const body = await res.json();
            const items: Record<string, unknown>[] = body.data;
            expect(items).toHaveLength(1);
            for (const field of FORBIDDEN_FIELDS) {
                expect(items[0], `field '${field}' must not be present`).not.toHaveProperty(field);
            }
        });

        it('should include the public card fields in each similar accommodation item', async () => {
            const res = await get();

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
         * These tests call AccommodationPublicSchema.safeParse() directly, so a schema revert
         * is caught regardless of the HTTP response. They are the single copy of the
         * AccommodationPublicSchema strip checks the by-destination and top-rated
         * schema-enforcement suites used to repeat verbatim (HOS-2807 T-6.5).
         *
         * UUID note: AccommodationIdSchema enforces RFC 4122 variant + version pattern.
         * Use well-formed v4 UUIDs — all-zero UUIDs with non-zero last segments fail.
         */
        const TEST_UUID = '123e4567-e89b-12d3-a456-426614174000';
        const TEST_UUID_2 = '123e4567-e89b-12d3-a456-426614174001';
        const PUBLIC_CARD = {
            id: TEST_UUID,
            slug: 'similar-test',
            name: 'Similar Test',
            type: 'CABIN',
            summary: 'A short summary for testing purposes here.',
            description:
                'A longer description that satisfies the minimum length requirement for accommodation.',
            isFeatured: false,
            destinationId: TEST_UUID_2
        };

        it('AccommodationPublicSchema.safeParse() strips createdById, updatedById, deletedAt, deletedById', () => {
            const result = AccommodationPublicSchema.safeParse({
                ...PUBLIC_CARD,
                createdById: TEST_UUID,
                updatedById: TEST_UUID,
                deletedAt: new Date(),
                deletedById: TEST_UUID,
                createdAt: new Date(),
                updatedAt: new Date()
            });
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
            const result = AccommodationPublicSchema.safeParse({
                ...PUBLIC_CARD,
                adminInfo: { notes: 'Private note', favorite: false },
                publicationStatus: 'MODERATED',
                lastWarnedAt: new Date(),
                translationMeta: { es: { name: { status: 'approved' } } }
            });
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

    describe('Query parameters', () => {
        it.each([3, 4])('should accept ?limit=%i and pass it to the query', async (limit) => {
            const res = await get(`${SIMILAR_URL}?limit=${limit}`);

            expect(res.status).toBe(200);
            expect(dbState.lastFindManyArgs).toMatchObject({ limit });
        });

        it('should reject limit values above 12 with 400', async () => {
            const res = await get(`${SIMILAR_URL}?limit=100`);

            expect(res.status).toBe(400);
            expect(dbState.lastFindManyArgs).toBeNull();
        });
    });

    describe('HTTP method restrictions', () => {
        it('should reject POST requests', async () => {
            const res = await app.request(SIMILAR_URL, { method: 'POST', headers: HEADERS });

            expect(res.status).toBe(404);
        });
    });
});
