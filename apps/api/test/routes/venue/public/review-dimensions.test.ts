/**
 * @file review-dimensions.test.ts
 * @description HOS-3255 — the public `getBySlug` response publishes the ids of
 * the review dimensions that apply to the venue, and keeps every stored
 * aggregate, including ones its current lines no longer offer (D-7).
 *
 * This reads the HTTP response, not the projector's return value:
 * `VenuePublicSchema` silently discards a field missing from its `.extend`.
 */
import type { VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { venueSvc, menu, events, specials, effectiveSet } = vi.hoisted(() => ({
    venueSvc: { getBySlug: vi.fn() },
    menu: vi.fn(),
    events: vi.fn(),
    specials: vi.fn(),
    effectiveSet: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        VenueService: vi.fn().mockImplementation(function () {
            return {
                getBySlug: (...args: unknown[]) => venueSvc.getBySlug(...args),
                model: {}
            };
        }),
        getVenueMenu: menu,
        getVenueEvents: events,
        getVenueDailySpecials: specials
    };
});

vi.mock('../../../../src/utils/listing-catalog-relations', () => ({
    fetchVenueAmenities: vi.fn(async () => []),
    fetchVenueFeatures: vi.fn(async () => [])
}));

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet })
}));

import { initApp } from '../../../../src/app';
import type { AppOpenAPI } from '../../../../src/types';
import { validateApiEnv } from '../../../../src/utils/env';

const PUBLIC_HEADERS: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'vitest'
};

const OWNER_ID = 'eeeeeeee-0000-4000-8000-000000001866';
const VENUE_ID = 'aaaaaaaa-0000-4000-8000-000000001866';
const DESTINATION_ID = 'dddddddd-0000-4000-8000-000000001866';

/** A persisted aggregate with food + service (food survives from an old type). */
const RATING = {
    food: { average: 5, count: 1 },
    service: { average: 4, count: 2 }
} as const;

type VenueOverrides = {
    readonly slug: string;
    readonly type: string;
    readonly businessLines: readonly string[];
    readonly rating?: unknown;
};

/**
 * The minimum a public venue row must carry to survive `VenuePublicSchema`.
 * `businessLines` is not in the response schema; it is read by the resolver
 * before projection, exactly as the real service row provides it.
 */
function makeVenue({
    slug,
    type,
    businessLines,
    rating = RATING
}: VenueOverrides): Record<string, unknown> {
    return {
        id: VENUE_ID,
        ownerId: OWNER_ID,
        slug,
        name: 'Test venue',
        type,
        businessLines,
        rating,
        summary: 'A test venue.',
        description: 'A detailed test description for this venue listing.',
        destinationId: DESTINATION_ID,
        publicationStatus: 'PUBLISHED',
        averageRating: 4.5,
        reviewsCount: 2,
        isFeatured: false,
        featuredByEntitlement: false,
        media: null,
        seo: null,
        socialNetworks: null,
        nameI18n: null,
        summaryI18n: null,
        descriptionI18n: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        createdById: null,
        updatedById: null
    };
}

/** An owner holding no entitlement: dimensions must not depend on the plan. */
function grantNothing(): void {
    effectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: vertical as VerticalEnum,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: []
            })
    );
}

let app: AppOpenAPI;

/** Reads the `data` envelope of the public route. */
async function getVenue(slug: string): Promise<Record<string, unknown>> {
    const res = await app.request(`/api/v1/public/venues/slug/${slug}`, {
        headers: PUBLIC_HEADERS
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    return body.data;
}

// Fresh app per test: validateApiEnv() re-reads env right before initApp.
beforeEach(async () => {
    vi.clearAllMocks();
    menu.mockResolvedValue({ data: { sections: [] }, error: null });
    events.mockResolvedValue({ data: { events: [] }, error: null });
    specials.mockResolvedValue({ data: { specials: [] }, error: null });
    grantNothing();
    validateApiEnv();
    app = await initApp();
});

describe('GET /public/venues/slug/:slug — reviewDimensions (HOS-3255)', () => {
    it.each([
        ['food', 'RESTAURANT', ['food'], ['food', 'service', 'ambiance', 'value']],
        [
            'nightlife',
            'BOLICHE',
            ['nightlife'],
            ['drinks', 'music', 'service', 'ambiance', 'value']
        ],
        [
            'both',
            'BAR',
            ['food', 'nightlife'],
            ['food', 'drinks', 'music', 'service', 'ambiance', 'value']
        ]
    ])('publishes the dimensions of a %s venue in order', async (_l, type, lines, expected) => {
        venueSvc.getBySlug.mockResolvedValue({
            data: makeVenue({ slug: 'venue', type, businessLines: lines })
        });

        const data = await getVenue('venue');

        expect(data.reviewDimensions).toEqual(expected);
        expect(data).not.toHaveProperty('reviewSectionStates');
    });

    it('keeps a stored food aggregate after the venue drops the food line', async () => {
        venueSvc.getBySlug.mockResolvedValue({
            data: makeVenue({ slug: 'boliche', type: 'BOLICHE', businessLines: ['nightlife'] })
        });

        const data = await getVenue('boliche');

        expect(data.rating).toMatchObject({ food: { average: 5, count: 1 } });
    });
});
