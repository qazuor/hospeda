/**
 * Tests for displayWeight validation on amenity, feature, and attraction entities.
 * Tests US-06: API Exposes Display Weight.
 *
 * Tests the HTTP schema validation layer that enforces displayWeight rules:
 * - Valid range: 1-100
 * - Default value: 50
 * - Integer-only (rejects decimals)
 * - Coercion from string to number
 *
 * Also verifies that the mock services return displayWeight in create responses.
 */
import {
    AmenityCreateHttpSchema,
    AttractionCreateHttpSchema,
    FeatureCreateHttpSchema
} from '@repo/schemas';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const { mockAmenitySearch, mockAttractionSearch, mockFeatureSearch } = vi.hoisted(() => ({
    mockAmenitySearch: vi.fn(),
    mockAttractionSearch: vi.fn(),
    mockFeatureSearch: vi.fn()
}));

// The three catalog services answer `search` with one row each, so the list responses go through
// their public schemas. `ServiceError` alignment: the suite-wide service-core mock loads a different
// class than the one the error mapper checks with `instanceof` (see `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AmenityService: class {
        search = mockAmenitySearch;
    },
    AttractionService: class {
        search = mockAttractionSearch;
    },
    FeatureService: class {
        search = mockFeatureSearch;
    }
}));

import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';

// =========================================================================
// HTTP SCHEMA VALIDATION TESTS
// =========================================================================
// These test the Zod schemas that guard the API boundary.
// The same schemas are used by createAdminRoute() for body validation.

describe('displayWeight HTTP schema validation (US-06)', () => {
    describe('AmenityCreateHttpSchema', () => {
        // name is an i18nText object ({ es, en, pt } all required) since
        // 4aa8ff2e3 (feat(schemas): i18n catalog name/description).
        const baseInput = {
            name: { es: 'Test Amenity', en: 'Test Amenity', pt: 'Test Amenity' },
            slug: 'test-amenity',
            type: 'GENERAL_APPLIANCES'
        };

        it('should accept displayWeight of 75', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 75
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(75);
            }
        });

        it('should accept minimum boundary value of 1', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(1);
            }
        });

        it('should accept maximum boundary value of 100', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 100
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(100);
            }
        });

        it('should default displayWeight to 50 when not provided', () => {
            const result = AmenityCreateHttpSchema.safeParse(baseInput);
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(50);
            }
        });

        it('should coerce string displayWeight to number', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: '75'
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(75);
            }
        });

        it('should reject displayWeight of 0 (below minimum)', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 0
            });
            expect(result.success).toBe(false);
        });

        it('should reject displayWeight of 101 (above maximum)', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 101
            });
            expect(result.success).toBe(false);
        });

        it('should reject non-integer displayWeight of 1.5', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1.5
            });
            expect(result.success).toBe(false);
        });

        it('should reject negative displayWeight', () => {
            const result = AmenityCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: -10
            });
            expect(result.success).toBe(false);
        });
    });

    describe('FeatureCreateHttpSchema', () => {
        // name is an i18nText object ({ es, en, pt } all required) since
        // 4aa8ff2e3 (feat(schemas): i18n catalog name/description).
        const baseInput = {
            name: { es: 'Test Feature', en: 'Test Feature', pt: 'Test Feature' },
            slug: 'test-feature',
            // Required since HOS-2058 N+1 made features.category NOT NULL.
            category: 'LOCATION'
        };

        it('should accept displayWeight of 75', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 75
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(75);
            }
        });

        it('should accept minimum boundary value of 1', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(1);
            }
        });

        it('should accept maximum boundary value of 100', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 100
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(100);
            }
        });

        it('should default displayWeight to 50 when not provided', () => {
            const result = FeatureCreateHttpSchema.safeParse(baseInput);
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(50);
            }
        });

        it('should coerce string displayWeight to number', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: '80'
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(80);
            }
        });

        it('should reject displayWeight of 0 (below minimum)', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 0
            });
            expect(result.success).toBe(false);
        });

        it('should reject displayWeight of 101 (above maximum)', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 101
            });
            expect(result.success).toBe(false);
        });

        it('should reject non-integer displayWeight of 1.5', () => {
            const result = FeatureCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1.5
            });
            expect(result.success).toBe(false);
        });
    });

    describe('AttractionCreateHttpSchema', () => {
        const baseInput = {
            name: 'Test Attraction',
            description: 'A test attraction for integration testing',
            icon: 'MapPinIcon'
        };

        it('should accept displayWeight of 75', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 75
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(75);
            }
        });

        it('should accept minimum boundary value of 1', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(1);
            }
        });

        it('should accept maximum boundary value of 100', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 100
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(100);
            }
        });

        it('should default displayWeight to 50 when not provided', () => {
            const result = AttractionCreateHttpSchema.safeParse(baseInput);
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(50);
            }
        });

        it('should coerce string displayWeight to number', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: '90'
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.displayWeight).toBe(90);
            }
        });

        it('should reject displayWeight of 0 (below minimum)', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 0
            });
            expect(result.success).toBe(false);
        });

        it('should reject displayWeight of 101 (above maximum)', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 101
            });
            expect(result.success).toBe(false);
        });

        it('should reject non-integer displayWeight of 1.5', () => {
            const result = AttractionCreateHttpSchema.safeParse({
                ...baseInput,
                displayWeight: 1.5
            });
            expect(result.success).toBe(false);
        });
    });
});

// =========================================================================
// API PASSTHROUGH TESTS
// =========================================================================
// Verify that displayWeight is present in actual API responses.
// Mock services (setup.ts) return items with displayWeight values,
// so these tests confirm the full request pipeline preserves the field.

describe('displayWeight passthrough in API responses (US-06)', () => {
    let app: ReturnType<typeof initApp>;
    const headers = {
        'user-agent': 'vitest',
        'content-type': 'application/json'
    };

    beforeAll(() => {
        validateApiEnv();
        app = initApp();
        mockAmenitySearch.mockResolvedValue({
            data: {
                items: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174001',
                        slug: 'wifi',
                        applicableVerticals: ['accommodation'],
                        type: 'CONNECTIVITY',
                        isFeatured: false,
                        displayWeight: 70
                    }
                ],
                total: 1
            }
        });
        mockAttractionSearch.mockResolvedValue({
            data: {
                items: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174002',
                        slug: 'river-beach',
                        name: 'River beach',
                        description: 'A wide river beach with calm water and shade.',
                        isFeatured: false,
                        isBuiltin: false,
                        displayWeight: 40,
                        destinationId: '123e4567-e89b-42d3-a456-426614174003'
                    }
                ],
                total: 1
            }
        });
        mockFeatureSearch.mockResolvedValue({
            data: {
                items: [
                    {
                        id: '123e4567-e89b-42d3-a456-426614174004',
                        slug: 'swimming-pool',
                        applicableVerticals: ['accommodation'],
                        category: 'OFFER_PROFILE',
                        isFeatured: false,
                        isBuiltin: true,
                        displayWeight: 90
                    }
                ],
                total: 1
            }
        });
    });

    it.each([
        ['amenities', 70],
        ['attractions', 40],
        ['features', 90]
    ] as const)('includes the stored displayWeight in the public %s list response items', async (entity, expectedWeight) => {
        const res = await app.request(`/api/v1/public/${entity}`, { headers });

        expect(res.status).toBe(200);
        const body = await res.json();
        const items = body.data.items;
        expect(items).toHaveLength(1);
        expect(items[0].displayWeight).toBe(expectedWeight);
    });
});
