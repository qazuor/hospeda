/**
 * HOS-4129 — the `get_listing` answer of a listing WITHOUT units (a common
 * accommodation, a venue, an experience) is byte for byte the one it gave before
 * the tool learned to read complexes and hotels. The snapshots were written by the
 * code of that moment: never update them to make a change pass.
 *
 * @module test/mcp/tools/listing/get-listing.common-regression
 */

import { PublicationStatusEnum } from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    DestinationService,
    ExperienceService,
    VenueService
} from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ evaluate: vi.fn(), range: vi.fn() }));
const relations = vi.hoisted(() => ({
    accommodation: async () => [{ id: 'cat-1', slug: 'wifi' }],
    amenity: async () => [{ amenityId: 'cat-1', slug: 'wifi' }],
    feature: async () => [{ featureId: 'cat-2', slug: 'river_view' }]
}));

vi.mock('../../../../src/utils/accommodation-catalog-relations', () => ({
    fetchProtectedAmenities: relations.accommodation,
    fetchProtectedFeatures: relations.accommodation
}));
vi.mock('../../../../src/utils/listing-catalog-relations', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../src/utils/listing-catalog-relations')>()),
    fetchVenueAmenities: relations.amenity,
    fetchVenueFeatures: relations.feature,
    fetchExperienceAmenities: relations.amenity,
    fetchExperienceFeatures: relations.feature
}));
vi.mock('../../../../src/services/listing-publication/listing-publish-completeness', () => ({
    evaluateListingPublishCompleteness: mocks.evaluate,
    readIncompleteListingIds: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accommodationOccupancyModel: { findByAccommodationAndRange: mocks.range }
}));

import { getListingTool } from '../../../../src/mcp/tools/listing/get-listing';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { injectClock } from '../../../../src/utils/clock';
import { env, validateApiEnv } from '../../../../src/utils/env';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const LISTING_ID = '9a1f5c2e-6b7d-4e8f-a0b1-c2d3e4f5a6b7';
const actor = {
    id: OWNER_ID,
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

const row = {
    id: LISTING_ID,
    ownerId: OWNER_ID,
    name: 'Cabaña del Río',
    slug: 'cabana-del-rio',
    publicationStatus: PublicationStatusEnum.PUBLISHED,
    summary: 'Frente al río',
    description: 'A metros del río Uruguay.',
    contactInfo: { mobilePhone: '+5493442123456', website: 'https://example.com' },
    destinationId: '77777777-7777-4777-8777-777777777777',
    location: { street: 'Calle Urquiza', number: '123' },
    meetingPoint: null,
    openingHours: { monday: { isOpen: true, shifts: [{ open: '09:00', close: '18:00' }] } },
    price: { price: 50000, currency: 'ARS' },
    extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 },
    media: { featuredImage: { url: 'a' }, gallery: [{ url: 'b' }] }
};

const SERVICES = {
    accommodation: AccommodationService,
    venue: VenueService,
    experience: ExperienceService
} as const;

describe('get_listing without units', () => {
    let originalSiteUrl: string;

    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => new Date('2026-12-08T15:00:00Z') } });
        originalSiteUrl = env.HOSPEDA_SITE_URL;
        env.HOSPEDA_SITE_URL = 'https://hospeda.test';
    });

    afterAll(() => {
        env.HOSPEDA_SITE_URL = originalSiteUrl;
    });

    beforeEach(() => {
        mocks.evaluate.mockResolvedValue({ complete: false, missing: ['price'] });
        mocks.range.mockResolvedValue([]);
        vi.spyOn(DestinationService.prototype, 'getById').mockResolvedValue({
            data: { id: row.destinationId, name: 'Concepción del Uruguay' }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([
        ['accommodation', {}],
        ['accommodation', { family: 'SINGLE', unitNoun: null }],
        ['venue', {}],
        ['experience', {}]
    ] as const)('answers a common %s (%o) as before', async (vertical, overrides) => {
        // Arrange
        vi.spyOn(SERVICES[vertical].prototype, 'getById').mockResolvedValue({
            data: { ...row, ...overrides }
        } as never);

        // Act
        const outcome = await runTool({
            definition: getListingTool,
            actor,
            input: { vertical, id: LISTING_ID },
            context: { channel: 'mcp' }
        });

        // Assert
        expect(outcome.ok).toBe(true);
        expect(JSON.stringify(outcome)).toMatchSnapshot();
    });
});
