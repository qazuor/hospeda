/**
 * Regression tests for SPEC-210 PR1 — accommodation getTopRatedByDestination route.
 *
 * Documents and reproduces TWO bugs present before the SPEC-210 fix:
 *
 * BUG 1 — SHAPE BUG (latent 500):
 *   The handler returned `result.data || []` which resolves to
 *   `{ accommodations: Accommodation[] }` (the AccommodationListWrapper shape).
 *   The responseSchema was `AccommodationTopRatedOutputSchema =
 *   PaginationResultSchema(AccommodationSchema)` which expects
 *   `{ data: [...], pagination: {...} }`.
 *   `stripWithSchema` is strict: when safeParse fails it throws
 *   `ServiceError(INTERNAL_ERROR)` → HTTP 500.
 *   Fix: handler wraps the flat array into `{ data: [...], pagination: {...} }`.
 *
 * BUG 2 — SECURITY LEAK:
 *   The responseSchema used `AccommodationSchema` (full entity) exposing
 *   `createdById`, `updatedById`, `deletedAt`, `deletedById`, `adminInfo`,
 *   `publicationStatus`, `lastWarnedAt`, `translationMeta`, etc.
 *   Fix: responseSchema uses `PaginationResultSchema(AccommodationPublicSchema)`
 *   which strips all internal-only fields at the schema layer.
 *
 * Endpoint: GET /api/v1/public/accommodations/destination/{destinationId}/top-rated
 */

import { AccommodationPublicSchema, PaginationResultSchema } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetTopRated } = vi.hoisted(() => ({ mockGetTopRated: vi.fn() }));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return { getTopRatedByDestination: mockGetTopRated };
        })
    };
});

// The owner-grant projection reads the effective set (database); it is covered by its own suite.
vi.mock('../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodations: async ({ listings }: { listings: readonly unknown[] }) => listings
}));

import { initApp } from '../../src/app.js';
import { clearCache } from '../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../src/types.js';

const ROW_ID = '123e4567-e89b-42d3-a456-426614174000';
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

/** A service row that carries every internal-only field next to the public card fields. */
const LEAKY_ROW = {
    id: ROW_ID,
    slug: 'top-rated-test',
    name: 'Top Rated Test',
    type: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description:
        'A longer description that satisfies the minimum length requirement for accommodation.',
    isFeatured: false,
    destinationId: DESTINATION_ID,
    createdById: ROW_ID,
    updatedById: ROW_ID,
    deletedAt: null,
    deletedById: ROW_ID,
    adminInfo: { notes: 'Private admin note', favorite: true },
    publicationStatus: 'PUBLISHED',
    lastWarnedAt: new Date('2026-01-01T00:00:00.000Z'),
    translationMeta: { en: { name: { status: 'approved' } } },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

describe('GET /api/v1/public/accommodations/destination/:id/top-rated — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = `/api/v1/public/accommodations/destination/${DESTINATION_ID}/top-rated`;
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        vi.clearAllMocks();
        mockGetTopRated.mockResolvedValue({
            data: { accommodations: [LEAKY_ROW] },
            error: undefined
        });
    });

    describe('Public Access', () => {
        it('should answer 200 without authentication and call the service with the destination', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            expect(mockGetTopRated).toHaveBeenCalledTimes(1);
            expect(mockGetTopRated.mock.calls[0]?.[1]).toMatchObject({
                destinationId: DESTINATION_ID
            });
        });
    });

    describe('BUG 1 — Shape regression (latent 500) (SPEC-210)', () => {
        /**
         * REGRESSION: before SPEC-210 the handler returned `result.data || []`
         * which resolves to `{ accommodations: Accommodation[] }`, while the
         * responseSchema expects `{ data: [...], pagination: {...} }`, so
         * `stripWithSchema` threw → HTTP 500 whenever the service returned data.
         */
        it('should return a paginated envelope { data, pagination }, not { accommodations }', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body).toHaveProperty('success', true);
            const inner = body.data as Record<string, unknown>;
            expect(Array.isArray(inner.data)).toBe(true);
            expect(inner).not.toHaveProperty('accommodations');
            expect(inner.pagination).toEqual({
                page: 1,
                pageSize: 10,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false
            });
        });

        it('should answer 200 with a positive pageSize and totalPages 0 when nothing is rated (no 500 on empty)', async () => {
            mockGetTopRated.mockResolvedValue({ data: { accommodations: [] }, error: undefined });

            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.data).toEqual([]);
            expect(body.data.pagination).toMatchObject({ pageSize: 10, total: 0, totalPages: 0 });
        });
    });

    describe('BUG 2 — Field-level leak regression (SPEC-210)', () => {
        /**
         * REGRESSION: responseSchema used the FULL entity schema, leaking
         * BaseAuditFields and every admin-only field. It now uses
         * PaginationResultSchema(AccommodationPublicSchema), which strips them.
         */
        it('should NOT leak internal-only fields in any accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            const items: Record<string, unknown>[] = body.data.data;
            expect(items).toHaveLength(1);
            for (const field of FORBIDDEN_FIELDS) {
                expect(items[0], `field '${field}' must not be present`).not.toHaveProperty(field);
            }
        });

        it('should include public card fields in each accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.data[0]).toMatchObject({
                id: ROW_ID,
                slug: 'top-rated-test',
                name: 'Top Rated Test'
            });
        });
    });

    describe('Schema unit tests — always run (no DB required)', () => {
        /**
         * These tests call AccommodationPublicSchema.safeParse() directly.
         * They ALWAYS run regardless of DB availability or HTTP response status,
         * ensuring that a schema revert would be caught even in the DB-less CI env.
         *
         * Build a raw object that includes all known internal/audit fields and
         * verify that AccommodationPublicSchema strips every one of them.
         *
         * UUID note: AccommodationIdSchema enforces RFC 4122 variant + version pattern
         * (version 1-8, variant 89ab). Use a well-formed v4 UUID like
         * '123e4567-e89b-12d3-a456-426614174000' in tests — all-zero UUIDs with
         * a non-zero last segment (e.g. '...000000000001') fail the pattern.
         */
        // Well-formed v4 UUIDs safe for use in schema unit tests
        const TEST_UUID = '123e4567-e89b-12d3-a456-426614174000';
        const TEST_UUID_2 = '123e4567-e89b-12d3-a456-426614174001';

        it('AccommodationPublicSchema strips internal audit fields (createdById, updatedById, deletedAt, deletedById)', () => {
            const raw = {
                // Minimum required public fields
                id: TEST_UUID,
                slug: 'test-accommodation',
                name: 'Test Accommodation',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
                // Internal/audit fields that must be stripped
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

        it('AccommodationPublicSchema strips adminInfo and publicationStatus', () => {
            const raw = {
                id: TEST_UUID,
                slug: 'test-accommodation',
                name: 'Test Accommodation',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
                // Admin-only fields that must be stripped
                adminInfo: { notes: 'Internal admin note', favorite: true },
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

        it('Pagination envelope with zero results uses positive pageSize and totalPages=0 (no 500 on empty)', () => {
            /**
             * REGRESSION for the pageSize=total bug:
             * When total===0, the old code set pageSize: 0 which fails
             * z.number().int().positive() → stripWithSchema throws → HTTP 500.
             * After the fix: pageSize is the fixed TOP_RATED_PAGE_SIZE constant (10),
             * and totalPages is 0 (semantically honest: zero pages when zero items).
             * Both satisfy their schema constraints: positive() passes for 10, min(0) passes for 0.
             */
            const schema = PaginationResultSchema(AccommodationPublicSchema);

            const emptyEnvelope = {
                data: [],
                pagination: {
                    page: 1,
                    pageSize: 10, // Fixed constant, NOT 0
                    total: 0,
                    totalPages: 0, // 0 pages when 0 items
                    hasNextPage: false,
                    hasPreviousPage: false
                }
            };

            const result = schema.safeParse(emptyEnvelope);
            expect(
                result.success,
                'Empty-result envelope must parse successfully — pageSize=10 satisfies positive(), totalPages=0 satisfies min(0)'
            ).toBe(true);
        });
    });

    describe('Path parameter validation', () => {
        it('should return 400 for a non-UUID destination ID', async () => {
            const res = await app.request(
                '/api/v1/public/accommodations/destination/not-a-uuid/top-rated',
                { method: 'GET', headers }
            );

            expect(res.status).toBe(400);
            expect(mockGetTopRated).not.toHaveBeenCalled();
        });
    });
});
