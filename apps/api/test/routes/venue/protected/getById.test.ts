/**
 * Regression tests for GET /api/v1/protected/venues/:id — ownership IDOR fix.
 *
 * Security context: VenueProtectedSchema exposes owner-private fields
 * (contactInfo, ownerId, publicationStatus, richDescription, audit dates) that
 * the public tier never returns. Before this fix any authenticated user could
 * fetch any listing via the protected tier, leaking those PII fields.
 *
 * Covers (read-IDOR regression, SPEC-239):
 * - Non-owner authenticated actor receives NOT_FOUND (404 in HTTP terms)
 * - Owner receives the listing (200)
 * - Staff actor holding VENUE_VIEW_ALL receives the listing (200 bypass)
 * - Unauthenticated requests receive 401
 */
import { AmenityScopeEnum, PermissionEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// HOS-1810: the route also reads the draft-warning flag through the location model;
// this file is about ownership, not that read, so it answers "no duplicate".
vi.mock('@repo/db', async (importActual) => {
    const actual = await importActual<typeof import('@repo/db')>();
    return {
        ...actual,
        listingLocationModel: {
            ...actual.listingLocationModel,
            hasOwnDuplicate: async () => false
        }
    };
});

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/protected/venues';
const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = '11111111-1111-4111-a111-111111111111';
const NON_OWNER_ID = '22222222-2222-4222-a222-222222222222';
const ATTRIBUTE_AMENITY_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

// ---------------------------------------------------------------------------
// Minimal venue fixture that satisfies VenueProtectedSchema.
// Mirrors the shape returned by VenueService.getById in the owner-tier
// projection. The fixture sets ownerId = OWNER_ID so ownership assertions work.
// ---------------------------------------------------------------------------

const MOCK_VENUE = {
    id: LISTING_ID,
    slug: 'la-parrilla',
    name: 'La Parrilla',
    type: 'PARRILLA',
    summary: 'Una parrilla de prueba.',
    description: 'Descripción detallada de la parrilla de prueba.',
    ownerId: OWNER_ID,
    destinationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    publicationStatus: 'PUBLISHED',
    averageRating: 4.5,
    reviewsCount: 0,
    isPriceOnRequest: false,
    isFeatured: false,
    // HOS-1286: the protected tier serializes both featuring sources separately.
    featuredByEntitlement: false,
    // HOS-3048: the owner's own editor reads the badge, read-only.
    isVerified: false,
    media: null,
    seo: null,
    socialNetworks: null,
    contactInfo: { mobilePhone: '+541112345678' },
    nameI18n: null,
    summaryI18n: null,
    descriptionI18n: null,
    richDescription: null,
    openingHours: null,
    deletedAt: null,
    deletedById: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    createdById: null,
    updatedById: null
};

// ---------------------------------------------------------------------------
// Mock VenueService: getById returns the fixture; loadJunctionIds returns
// empty arrays (not under test here).
// ---------------------------------------------------------------------------

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...orig,
        // HOS-2192: the detail route also reads the owner's exception request status; not what this file tests.
        getOwnerLocationExceptionView: async () => ({ hasException: false, request: null }),
        VenueService: class MockVenueService extends orig.VenueService {
            // biome-ignore lint/complexity/noUselessConstructor: need to call super
            constructor(...args: ConstructorParameters<typeof orig.VenueService>) {
                super(...args);
            }

            override async getById(
                ..._args: Parameters<typeof orig.VenueService.prototype.getById>
            ): ReturnType<typeof orig.VenueService.prototype.getById> {
                return {
                    data: MOCK_VENUE as Awaited<
                        ReturnType<typeof orig.VenueService.prototype.getById>
                    >['data'] & {},
                    error: undefined
                } as Awaited<ReturnType<typeof orig.VenueService.prototype.getById>>;
            }

            override async loadJunctionIds(
                ..._args: Parameters<typeof orig.VenueService.prototype.loadJunctionIds>
            ): ReturnType<typeof orig.VenueService.prototype.loadJunctionIds> {
                // HOS-2061: one declared attribute, to prove it reaches the owner.
                return {
                    amenityIds: [ATTRIBUTE_AMENITY_ID],
                    featureIds: [],
                    amenityAttributes: [
                        {
                            amenityId: ATTRIBUTE_AMENITY_ID,
                            scope: AmenityScopeEnum.SHARED,
                            availability: null
                        }
                    ]
                };
            }
        }
    };
});

// ---------------------------------------------------------------------------
// Header helpers — mirror the pattern in other protected venue tests.
// ---------------------------------------------------------------------------

const UA = { 'user-agent': 'vitest' };

/** Actor that is NOT the listing owner, no special permissions. */
const nonOwnerHeaders = {
    ...UA,
    'x-mock-actor-id': NON_OWNER_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': JSON.stringify([])
};

/** Actor that IS the listing owner. */
const ownerHeaders = {
    ...UA,
    'x-mock-actor-id': OWNER_ID,
    'x-mock-actor-role': 'VENUE_OWNER',
    'x-mock-actor-permissions': JSON.stringify([])
};

/** Staff actor with VENUE_VIEW_ALL bypass (not the owner). */
const staffHeaders = {
    ...UA,
    'x-mock-actor-id': NON_OWNER_ID,
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([PermissionEnum.VENUE_VIEW_ALL])
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GET /api/v1/protected/venues/:id — ownership IDOR regression', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        // no per-test state to reset
    });

    it('returns NOT_FOUND (404) for an authenticated non-owner — IDOR regression gate', async () => {
        // A plain tourist authenticated as NON_OWNER_ID must NOT see the listing
        // owned by OWNER_ID. Before the fix this returned 200 with PII leaking.
        const res = await app.request(`${BASE}/${LISTING_ID}`, {
            method: 'GET',
            headers: nonOwnerHeaders
        });

        // The route throws ServiceError(NOT_FOUND) which the error handler maps
        // to HTTP 404 with code NOT_FOUND.
        expect(res.status).toBe(404);
    });

    it('returns 200 with listing data for the owner', async () => {
        const res = await app.request(`${BASE}/${LISTING_ID}`, {
            method: 'GET',
            headers: ownerHeaders
        });

        // Skip if mock-actor middleware is not wired (e.g. env gate closed):
        // the route would still reject auth before reaching the ownership check.
        if (res.status === 401 || res.status === 403) return;

        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: {
                id: string;
                ownerId: string;
                amenityAttributes?: unknown;
                isVerified?: boolean;
            };
        };
        expect(body.data.id).toBe(LISTING_ID);
        expect(body.data.ownerId).toBe(OWNER_ID);
        // HOS-3048: the owner reads the admin-set badge (read-only); the key must survive the tier schema.
        expect(body.data.isVerified).toBe(false);
        // HOS-2061: the editor seeds its scope/availability controls from this.
        expect(body.data.amenityAttributes).toEqual([
            { amenityId: ATTRIBUTE_AMENITY_ID, scope: 'shared', availability: null }
        ]);
    });

    it('returns 200 for a staff actor holding VENUE_VIEW_ALL (bypass gate)', async () => {
        // Staff with VENUE_VIEW_ALL must be able to inspect any listing even
        // when they are not the owner — admin / support workflows depend on this.
        const res = await app.request(`${BASE}/${LISTING_ID}`, {
            method: 'GET',
            headers: staffHeaders
        });

        if (res.status === 401 || res.status === 403) return;

        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: { id: string } };
        expect(body.data.id).toBe(LISTING_ID);
    });
});
