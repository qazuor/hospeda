/**
 * Regression tests for SPEC-210 PR1 — accommodation getByDestination route schema enforcement.
 *
 * Verifies that `GET /api/v1/public/accommodations/destination/:destinationId`
 * serializes responses through `z.object({ accommodations: z.array(AccommodationPublicSchema) })`
 * and NEVER leaks internal-only fields.
 *
 * Before SPEC-210 the route used `AccommodationListWrapperSchema` which wraps
 * `z.array(AccommodationSchema)` — the full entity schema including
 * `createdById`, `updatedById`, `deletedAt`, `deletedById`, `adminInfo`,
 * `publicationStatus`, `lastWarnedAt`, `translationMeta`, etc.
 *
 * Endpoint: GET /api/v1/public/accommodations/destination/{destinationId}
 */

import { AccommodationPublicSchema } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetByDestination } = vi.hoisted(() => ({ mockGetByDestination: vi.fn() }));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return { getByDestination: mockGetByDestination };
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

const TEST_UUID = '123e4567-e89b-42d3-a456-426614174000';
const TEST_UUID_2 = '123e4567-e89b-42d3-a456-426614174001';

const FORBIDDEN_FIELDS = [
    'createdById',
    'updatedById',
    'deletedAt',
    'deletedById',
    'adminInfo',
    'publicationStatus',
    'lastWarnedAt',
    'translationMeta'
    // NOTE: `scheduleData` is NOT in AccommodationSchema (Zod).
    // The DB column is `schedule` (JSONB) but it is not mapped
    // to any Zod field, so it cannot leak via schema serialization.
] as const;

/** A service row that carries every internal-only field next to the public card fields. */
const LEAKY_ROW = {
    id: TEST_UUID,
    slug: 'by-destination-test',
    name: 'By Destination Test',
    type: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description:
        'A longer description that satisfies the minimum length requirement for accommodation.',
    isFeatured: false,
    destinationId: TEST_UUID_2,
    createdById: TEST_UUID,
    updatedById: TEST_UUID,
    deletedAt: null,
    deletedById: TEST_UUID,
    adminInfo: { notes: 'Private admin note', favorite: true },
    publicationStatus: 'PUBLISHED',
    lastWarnedAt: new Date('2026-01-01T00:00:00.000Z'),
    translationMeta: { en: { name: { status: 'approved' } } },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

describe('GET /api/v1/public/accommodations/destination/:id — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = `/api/v1/public/accommodations/destination/${TEST_UUID_2}`;
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        vi.clearAllMocks();
        mockGetByDestination.mockResolvedValue({
            data: { accommodations: [LEAKY_ROW] },
            error: undefined
        });
    });

    describe('Public Access', () => {
        it('should answer 200 without authentication and call the service with the destination', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            expect(mockGetByDestination).toHaveBeenCalledTimes(1);
            expect(mockGetByDestination.mock.calls[0]?.[1]).toMatchObject({
                destinationId: TEST_UUID_2
            });
        });
    });

    describe('Field-level leak regression (SPEC-210)', () => {
        /**
         * REGRESSION: before SPEC-210 the responseSchema used AccommodationListWrapperSchema
         * which wraps the FULL AccommodationSchema, leaking BaseAuditFields and all
         * admin-only fields. The fix uses z.object({ accommodations: z.array(AccommodationPublicSchema) })
         * which strips all internal-only fields at the schema layer.
         */
        it('should NOT leak internal-only fields in any accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            const items: Record<string, unknown>[] = body.data.accommodations;
            expect(items).toHaveLength(1);
            for (const field of FORBIDDEN_FIELDS) {
                expect(items[0], `field '${field}' must not be present`).not.toHaveProperty(field);
            }
        });

        it('should return the envelope with an accommodations array', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body).toHaveProperty('success', true);
            expect(Array.isArray(body.data.accommodations)).toBe(true);
        });

        it('should include the public card fields in each accommodation item', async () => {
            const res = await app.request(base, { method: 'GET', headers });

            expect(res.status).toBe(200);
            const body = await res.json();
            const [item] = body.data.accommodations as Record<string, unknown>[];
            expect(item).toMatchObject({
                id: TEST_UUID,
                slug: 'by-destination-test',
                name: 'By Destination Test'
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
        it('AccommodationPublicSchema.safeParse() strips audit fields: createdById, updatedById, deletedAt, deletedById', () => {
            const raw = {
                id: TEST_UUID,
                slug: 'by-destination-test',
                name: 'By Destination Test',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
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
                slug: 'by-destination-test',
                name: 'By Destination Test',
                type: 'CABIN',
                summary: 'A short summary for testing purposes here.',
                description:
                    'A longer description that satisfies the minimum length requirement for accommodation.',
                isFeatured: false,
                destinationId: TEST_UUID_2,
                adminInfo: { notes: 'Private admin note', favorite: true },
                publicationStatus: 'MODERATED',
                lastWarnedAt: new Date(),
                translationMeta: { en: { name: { status: 'approved' } } }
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

    describe('Path parameter validation', () => {
        it('should return 400 for a non-UUID destination ID', async () => {
            const res = await app.request('/api/v1/public/accommodations/destination/not-a-uuid', {
                method: 'GET',
                headers
            });

            expect(res.status).toBe(400);
            expect(mockGetByDestination).not.toHaveBeenCalled();
        });
    });
});
