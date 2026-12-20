/**
 * HOS-2275: the public venue payload carries `reservationsEnabled`, the boolean
 * the web reads to show or hide the "Reservar" button.
 *
 * It must be true only when ALL hold: the owner's plan grants
 * `venue_reservations`, the venue's business lines offer the section, and the
 * owner switched reservations on. It is a bare boolean, so it cannot reveal which
 * of those failed (the plan above all). Same four reads HOS-1792 found uneven:
 * by-id, list, by-destination and by-slug.
 */

import { VenuePublicSchema, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const OWNER_PAID = 'eeeeeeee-0000-4000-8000-000000002275';
const OWNER_FREE = 'eeeeeeee-0000-4000-8000-000000002276';
const VENUE_ID = 'aaaaaaaa-0000-4000-8000-000000002275';
const VENUE_ID_2 = 'aaaaaaaa-0000-4000-8000-000000002276';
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

/** Grants `venue_reservations` to OWNER_PAID only. */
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
                        ? [{ key: 'venue_reservations', value: 1, strategy: 'MAX' }]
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

describe('HOS-2275 public reservationsEnabled flag', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        grantToPaidOwnerOnly();
        mockFindEnabledVenueIds.mockImplementation(
            async ({ venueIds }: { venueIds: readonly string[] }) => new Set(venueIds)
        );
    });

    it.each(
        READS
    )('%s is true for an entitled owner who switched reservations on', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(true);
    });

    it.each(
        READS
    )('%s is true for a nightlife venue too (both lines offer the section)', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID, VENUE_ID, ['nightlife']));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(true);
        expect(venue?.reservationKinds).toEqual(['VIP']);
    });

    it.each(
        READS
    )('%s is false when the owner plan does not grant it, without asking the switch', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_FREE));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(false);
        expect(mockFindEnabledVenueIds).not.toHaveBeenCalled();
    });

    it.each(
        READS
    )('%s is false when the owner paused or never configured reservations', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));
        mockFindEnabledVenueIds.mockResolvedValue(new Set());

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(false);
    });

    it.each(READS)('%s fails closed when the switch lookup throws', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));
        mockFindEnabledVenueIds.mockRejectedValue(new Error('db down'));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(false);
    });

    it.each(
        READS
    )('%s fails closed and is no-store when the effective set cannot be read', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_PAID));
        mockReadEffectiveSet.mockRejectedValue(new Error('billing unavailable'));

        // Act
        const res = await response(target, url);
        const payload = (await res.json()).data;
        const venue = Array.isArray(payload.items) ? payload.items[0] : payload;

        // Assert
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(venue.reservationsEnabled).toBe(false);
    });

    it.each([
        ['list', LIST, '/'],
        ['getByDestination', BY_DEST, `/destination/${DEST_ID}`]
    ] as const)('%s decides each item by its own owner with ONE switch query', async (_n, target, url) => {
        // Arrange
        mockSearch.mockResolvedValue({
            data: {
                items: [makeVenue(OWNER_FREE, VENUE_ID), makeVenue(OWNER_PAID, VENUE_ID_2)],
                total: 2
            },
            error: null
        });

        // Act
        const items = await venues(target, url);

        // Assert
        expect(items.map((item) => item.reservationsEnabled)).toEqual([false, true]);
        expect(mockFindEnabledVenueIds).toHaveBeenCalledTimes(1);
        expect(mockFindEnabledVenueIds).toHaveBeenCalledWith({ venueIds: [VENUE_ID_2] });
    });

    it('is kept by the public venue schema, which does not strip it', () => {
        // Act
        const shape = VenuePublicSchema.shape;

        // Assert
        expect(shape.reservationsEnabled).toBeDefined();
    });
});
