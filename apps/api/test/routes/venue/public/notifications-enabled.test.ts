/**
 * HOS-2266: the public venue payload carries `notificationsEnabled`, the boolean
 * the web reads to show or hide the "Seguir" and "Avisame" buttons.
 *
 * It is true only when the owner's plan grants `venue_event_notifications`. It is
 * a bare boolean: it never names the plan nor the key. Checked on the four public
 * reads: by-id, list, by-destination and by-slug.
 */

import { VenuePublicSchema, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const OWNER_PAID = 'eeeeeeee-0000-4000-8000-000000002275';
const OWNER_FREE = 'eeeeeeee-0000-4000-8000-000000002276';
const VENUE_ID = 'aaaaaaaa-0000-4000-8000-000000002275';
const DEST_ID = 'dddddddd-0000-4000-8000-000000002275';

const mockGetById = vi.fn();
const mockGetBySlug = vi.fn();
const mockSearch = vi.fn();
const mockReadEffectiveSet = vi.fn();
const { mockFindVenueIdsWithActivePromo, mockFindEnabledVenueIds } = vi.hoisted(() => ({
    mockFindVenueIdsWithActivePromo: vi.fn(async () => new Map()),
    mockFindEnabledVenueIds: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        ownerPromotionModel: Object.assign(Object.create(actual.ownerPromotionModel), {
            findVenueIdsWithActivePromo: mockFindVenueIdsWithActivePromo
        }),
        venueReservationSettingModel: Object.assign(
            Object.create(actual.venueReservationSettingModel),
            { findEnabledVenueIds: mockFindEnabledVenueIds }
        )
    };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        getVenueMenu: vi.fn(async () => ({ data: { sections: [] }, error: null })),
        getVenueEvents: vi.fn(async () => ({ data: { events: [] }, error: null })),
        getVenueDailySpecials: vi.fn(async () => ({ data: { specials: [] }, error: null })),
        VenueService: vi.fn().mockImplementation(function () {
            return {
                getById: mockGetById,
                getBySlug: mockGetBySlug,
                search: mockSearch,
                model: {}
            };
        })
    };
});

vi.mock('../../../../src/utils/listing-catalog-relations', () => ({
    fetchVenueAmenities: vi.fn(async () => []),
    fetchVenueFeatures: vi.fn(async () => [])
}));

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mockReadEffectiveSet })
}));

vi.mock('../../../../src/utils/actor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../src/utils/actor')>();
    return {
        ...actual,
        getActorFromContext: vi.fn(() => ({ id: 'x', roles: ['GUEST'], permissions: [] }))
    };
});

vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

vi.mock('../../../../src/utils/route-factory', () => {
    const build = (options: {
        method: 'get';
        path: string;
        handler: (
            c: unknown,
            p: Record<string, unknown>,
            b: unknown,
            q: Record<string, unknown>
        ) => Promise<unknown>;
    }) => {
        const app = new Hono<AppBindings>();
        app[options.method](options.path.replace(/\{([^}]+)\}/g, ':$1'), async (c) =>
            c.json({
                data: await options.handler(c, c.req.param(), undefined, c.req.query())
            })
        );
        return app;
    };
    return { createPublicRoute: build, createPublicListRoute: build };
});

function makeVenue(
    ownerId: string,
    id = VENUE_ID,
    businessLines: string[] = ['food']
): Record<string, unknown> {
    return {
        id,
        ownerId,
        businessLines,
        rating: {},
        featuredByEntitlement: false,
        isFeatured: false
    };
}

/** Grants `venue_event_notifications` to OWNER_PAID only. */
function grantToPaidOwnerOnly(): void {
    mockReadEffectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: vertical as VerticalEnum,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries:
                    userId === OWNER_PAID
                        ? [{ key: 'venue_event_notifications', value: 1, strategy: 'MAX' }]
                        : []
            })
    );
}

async function response(target: readonly [string, string], url: string) {
    const [modulePath, exportName] = target;
    const mod = (await import(modulePath)) as Record<string, Hono<AppBindings>>;
    const app = new Hono<AppBindings>();
    app.route('/', mod[exportName] as Hono<AppBindings>);
    return app.request(url);
}

async function venues(target: readonly [string, string], url: string) {
    const res = await response(target, url);
    expect(res.status).toBe(200);
    const payload = (await res.json()).data;
    return (Array.isArray(payload.items) ? payload.items : [payload]) as Array<
        Record<string, unknown>
    >;
}

const BY_ID = ['../../../../src/routes/venue/public/getById', 'publicGetVenueByIdRoute'] as const;
const BY_SLUG = [
    '../../../../src/routes/venue/public/getBySlug',
    'publicGetVenueBySlugRoute'
] as const;
const LIST = ['../../../../src/routes/venue/public/list', 'publicListVenuesRoute'] as const;
const BY_DEST = [
    '../../../../src/routes/venue/public/getByDestination',
    'publicGetVenuesByDestinationRoute'
] as const;

const READS = [
    ['getById', BY_ID, `/${VENUE_ID}`],
    ['getBySlug', BY_SLUG, '/slug/test-venue'],
    ['list', LIST, '/'],
    ['getByDestination', BY_DEST, `/destination/${DEST_ID}`]
] as const;

/** Points every read at ONE venue of the given owner. */
function serve(venue: Record<string, unknown>): void {
    mockGetById.mockResolvedValue({ data: venue, error: null });
    mockGetBySlug.mockResolvedValue({ data: venue, error: null });
    mockSearch.mockResolvedValue({ data: { items: [venue], total: 1 }, error: null });
}

describe('HOS-2266 public notificationsEnabled flag', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        grantToPaidOwnerOnly();
        mockFindEnabledVenueIds.mockImplementation(
            async ({ venueIds }: { venueIds: readonly string[] }) => new Set(venueIds)
        );
    });

    it.each(READS)('%s is true when the owner plan grants the key', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.notificationsEnabled).toBe(true);
    });

    it.each(READS)('%s is false when the owner plan lacks the key', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_FREE));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.notificationsEnabled).toBe(false);
    });

    it.each(READS)('%s is false when the effective set lookup fails', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));
        mockReadEffectiveSet.mockRejectedValue(new Error('db down'));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.notificationsEnabled).toBe(false);
    });

    it.each(READS)('%s never exposes the key nor the plan', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));

        // Act
        const [venue] = await venues(target, url);

        // Assert: a bare boolean, and no field names the key.
        expect(typeof venue?.notificationsEnabled).toBe('boolean');
        expect(JSON.stringify(venue)).not.toContain('venue_event_notifications');
    });

    it('does not read a second effective set per owner (one lookup serves the page)', async () => {
        // Arrange
        serve(makeVenue(OWNER_PAID));

        // Act
        await venues(LIST, '/');

        // Assert
        expect(mockReadEffectiveSet).toHaveBeenCalledTimes(1);
    });

    it('validates against VenuePublicSchema', async () => {
        // Arrange
        serve(makeVenue(OWNER_PAID));

        // Act
        const [venue] = await venues(BY_ID, `/${VENUE_ID}`);

        // Assert
        expect(
            VenuePublicSchema.shape.notificationsEnabled.safeParse(venue?.notificationsEnabled)
                .success
        ).toBe(true);
    });
});
