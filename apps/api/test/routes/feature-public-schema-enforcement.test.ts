/**
 * Regression tests for SPEC-210 PR2 — feature public routes schema enforcement.
 *
 * Verifies that the following routes serialize responses through `FeaturePublicSchema`
 * and NEVER leak the internal-only fields `lifecycleState`, `createdAt`, `updatedAt`,
 * `createdById`, `updatedById`, `deletedAt`, `deletedById`, and admin fields.
 *
 * Routes covered:
 *   GET /api/v1/public/features            (list.ts)
 *   GET /api/v1/public/features/accommodation/:id  (getFeaturesForAccommodation.ts)
 *
 * The "Schema unit tests — always run (no DB required)" block runs unconditionally
 * so a schema revert is caught even in the DB-less CI environment.
 */

import { FeaturePublicSchema } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSearch, mockForAccommodation } = vi.hoisted(() => ({
    mockSearch: vi.fn(),
    mockForAccommodation: vi.fn()
}));

// A FeatureService stand-in that answers the two reads the routes make, so each response goes
// through the route's response schema. `ServiceError` alignment: the suite-wide service-core mock
// loads a different class than the one the error mapper checks with `instanceof`
// (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    FeatureService: class {
        search = mockSearch;
        getFeaturesForAccommodation = mockForAccommodation;
    }
}));

import { initApp } from '../../src/app.js';
import { clearCache } from '../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Fields that must NEVER appear in a public feature response. */
const FORBIDDEN_FIELDS = [
    'lifecycleState',
    'createdAt',
    'updatedAt',
    'createdById',
    'updatedById',
    'deletedAt',
    'deletedById',
    'adminInfo'
] as const;

/**
 * Fields that must be present on every public feature item.
 * SPEC-266: the catalog `name` column was dropped; `slug` is the canonical
 * identifier and i18n key, and `applicableVerticals` is now a required field.
 */
const REQUIRED_PUBLIC_FIELDS = [
    'id',
    'slug',
    'applicableVerticals',
    // HOS-2058 N+1: `features.category` is NOT NULL and public.
    'category',
    'isFeatured',
    'isBuiltin'
] as const;

/**
 * Raw feature object that includes all internal fields.
 * Used by the always-running schema unit tests.
 */
const RAW_FEATURE_WITH_FORBIDDEN_FIELDS = {
    // Public fields (required)
    id: '123e4567-e89b-12d3-a456-426614174001',
    slug: 'swimming-pool',
    // SPEC-266: `name` was dropped from the catalog; `slug` is the i18n key.
    // applicableVerticals is now required (min 1).
    applicableVerticals: ['accommodation'],
    category: 'OFFER_PROFILE',
    // description is i18nText({ min: 10, max: 500 }).nullish()
    description: {
        es: 'Una piscina privada al aire libre disponible todo el año',
        en: 'A private outdoor pool available year round',
        pt: 'Uma piscina privada ao ar livre disponível o ano todo'
    },
    icon: 'pool',
    isBuiltin: true,
    isFeatured: false,
    displayWeight: 50,
    // Internal-only fields that must be stripped by FeaturePublicSchema
    lifecycleState: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: '123e4567-e89b-12d3-a456-000000000001',
    updatedById: null,
    deletedAt: null,
    deletedById: null,
    adminInfo: { someInternalKey: true }
};

// ---------------------------------------------------------------------------
// Schema unit tests — ALWAYS RUN (no DB required)
// ---------------------------------------------------------------------------

describe('FeaturePublicSchema — unit tests (no DB, always run) (SPEC-210)', () => {
    it('strips lifecycleState, createdAt, updatedAt, and all audit fields', () => {
        const result = FeaturePublicSchema.safeParse(RAW_FEATURE_WITH_FORBIDDEN_FIELDS);
        expect(result.success).toBe(true);
        if (result.success) {
            const data = result.data as Record<string, unknown>;
            for (const field of FORBIDDEN_FIELDS) {
                expect(data, `field "${field}" must be absent`).not.toHaveProperty(field);
            }
        }
    });

    it('preserves required public fields after parse', () => {
        const result = FeaturePublicSchema.safeParse(RAW_FEATURE_WITH_FORBIDDEN_FIELDS);
        expect(result.success).toBe(true);
        if (result.success) {
            const data = result.data as Record<string, unknown>;
            for (const field of REQUIRED_PUBLIC_FIELDS) {
                expect(data, `field "${field}" must be present`).toHaveProperty(field);
            }
        }
    });

    it('parses successfully with only the public field set (no extras)', () => {
        const minimal = {
            id: '123e4567-e89b-12d3-a456-426614174002',
            slug: 'wifi',
            // SPEC-266: `name` dropped; `applicableVerticals` now required (min 1).
            applicableVerticals: ['accommodation'],
            category: 'LOCATION',
            isBuiltin: true,
            isFeatured: false,
            displayWeight: 10
        };
        const result = FeaturePublicSchema.safeParse(minimal);
        expect(result.success).toBe(true);
    });

    it('rejects a public feature without a category (HOS-2058 N+1)', () => {
        const { category: _omit, ...withoutCategory } = RAW_FEATURE_WITH_FORBIDDEN_FIELDS;
        expect(FeaturePublicSchema.safeParse(withoutCategory).success).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Route-level regression tests (may be skipped if DB unavailable)
// ---------------------------------------------------------------------------

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

/** Asserts a serialized feature item carries no internal field and every public one. */
const expectPublicShape = (item: Record<string, unknown>): void => {
    for (const field of FORBIDDEN_FIELDS) {
        expect(item, `field "${field}" must be absent`).not.toHaveProperty(field);
    }
    for (const field of REQUIRED_PUBLIC_FIELDS) {
        expect(item, `field "${field}" must be present`).toHaveProperty(field);
    }
};

describe('GET /api/v1/public/features — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/features';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockSearch.mockReset();
        mockSearch.mockResolvedValue({
            data: { items: [RAW_FEATURE_WITH_FORBIDDEN_FIELDS], total: 1 }
        });
        clearCache();
    });

    it('answers 200 without authentication', async () => {
        const res = await app.request(base, { method: 'GET', headers: HEADERS });

        expect(res.status).toBe(200);
        expect(mockSearch).toHaveBeenCalledOnce();
    });

    it('does NOT include lifecycleState, createdAt, updatedAt, or audit fields in any list item', async () => {
        const res = await app.request(base, { method: 'GET', headers: HEADERS });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toHaveLength(1);
        expectPublicShape(body.data.items[0]);
    });
});

describe('GET /api/v1/public/features/accommodation/:id — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/features/accommodation/123e4567-e89b-42d3-a456-426614174000';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockForAccommodation.mockReset();
        mockForAccommodation.mockResolvedValue({
            data: { features: [RAW_FEATURE_WITH_FORBIDDEN_FIELDS] }
        });
        clearCache();
    });

    it('answers 200 without authentication', async () => {
        const res = await app.request(base, { method: 'GET', headers: HEADERS });

        expect(res.status).toBe(200);
        expect(mockForAccommodation).toHaveBeenCalledOnce();
    });

    it('does NOT include lifecycleState or audit fields in any feature item', async () => {
        const res = await app.request(base, { method: 'GET', headers: HEADERS });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toHaveLength(1);
        expectPublicShape(body.data.items[0]);
    });

    it('answers 404 NOT_FOUND when the service reports the accommodation missing', async () => {
        mockForAccommodation.mockResolvedValue({
            error: { code: 'NOT_FOUND', message: 'Accommodation not found' }
        });

        const res = await app.request(base, { method: 'GET', headers: HEADERS });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
    });

    it('answers 400 for a non-UUID accommodation id without reaching the service', async () => {
        const res = await app.request('/api/v1/public/features/accommodation/not-a-uuid', {
            method: 'GET',
            headers: HEADERS
        });

        expect(res.status).toBe(400);
        expect(mockForAccommodation).not.toHaveBeenCalled();
    });
});
