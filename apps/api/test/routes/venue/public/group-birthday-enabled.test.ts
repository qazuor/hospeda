/**
 * HOS-2277 / HOS-2278: the public venue payload carries `groupReservationsEnabled`
 * and `birthdayBenefit`, read exactly like `reservationsEnabled` (HOS-2275) on the
 * same four reads: by-id, by-slug, list and by-destination.
 *
 * - `groupReservationsEnabled` is true only when reservations are on AND the venue
 *   allows groups AND the owner's plan has `venue_group_reservations`.
 * - `birthdayBenefit` is the venue's ACTIVE benefit, only while the owner's plan has
 *   the group key; independent of the reservation switch (it is a sign on the
 *   listing, owner decision #44).
 * - Bare values: nothing of the owner, the plan or the venue row travels with them.
 * - FAIL CLOSED on any failed read, and ONE batched query per concern for a list.
 */

import { VenuePublicSchema, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const OWNER_GROUP = 'eeeeeeee-0000-4000-8000-000000002277';
const OWNER_RESERVATIONS_ONLY = 'eeeeeeee-0000-4000-8000-000000002278';
const OWNER_FREE = 'eeeeeeee-0000-4000-8000-000000002279';
const VENUE_ID = 'aaaaaaaa-0000-4000-8000-000000002277';
const VENUE_ID_2 = 'aaaaaaaa-0000-4000-8000-000000002278';
const VENUE_ID_3 = 'aaaaaaaa-0000-4000-8000-000000002279';
const DEST_ID = 'dddddddd-0000-4000-8000-000000002277';

const mockGetById = vi.fn();
const mockGetBySlug = vi.fn();
const mockSearch = vi.fn();
const mockReadEffectiveSet = vi.fn();
const { mockFindVenueIdsWithActivePromo, mockFindEnabled, mockFindGroupEnabled, mockFindBenefits } =
    vi.hoisted(() => ({
        mockFindVenueIdsWithActivePromo: vi.fn(async () => new Map()),
        mockFindEnabled: vi.fn(),
        mockFindGroupEnabled: vi.fn(),
        mockFindBenefits: vi.fn()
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
            { findEnabledVenueIds: mockFindEnabled, findGroupEnabledVenueIds: mockFindGroupEnabled }
        ),
        venueBirthdayBenefitModel: Object.assign(Object.create(actual.venueBirthdayBenefitModel), {
            findActiveByVenueIds: mockFindBenefits
        })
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

function makeVenue(ownerId: string, id = VENUE_ID): Record<string, unknown> {
    return {
        id,
        ownerId,
        businessLines: ['food'],
        rating: {},
        featuredByEntitlement: false,
        isFeatured: false
    };
}

const BENEFIT_ROW = {
    id: 'bbbbbbbb-0000-4000-8000-000000002277',
    venueId: VENUE_ID,
    isActive: true,
    titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: 'Sobremesa gratis' },
    descriptionI18n: { es: 'Para el cumpleañero', en: 'For you', pt: 'Para voce' },
    minPartySize: 4,
    requiresId: true,
    validWeekdays: [5, 6],
    deletedAt: null,
    createdById: OWNER_GROUP
};

/** The sign a visitor may read, and nothing else. */
const PUBLIC_SIGN = {
    title: BENEFIT_ROW.titleI18n,
    description: BENEFIT_ROW.descriptionI18n,
    minPartySize: 4,
    requiresId: true,
    validWeekdays: [5, 6]
};

/** OWNER_GROUP holds both keys, OWNER_RESERVATIONS_ONLY only the reservations one. */
function grantKeys(): void {
    mockReadEffectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: vertical as VerticalEnum,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries:
                    userId === OWNER_GROUP
                        ? [
                              { key: 'venue_reservations', value: 1, strategy: 'MAX' },
                              { key: 'venue_group_reservations', value: 1, strategy: 'MAX' }
                          ]
                        : userId === OWNER_RESERVATIONS_ONLY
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

/** Points every read at ONE venue. */
function serve(venue: Record<string, unknown>): void {
    mockGetById.mockResolvedValue({ data: venue, error: null });
    mockGetBySlug.mockResolvedValue({ data: venue, error: null });
    mockSearch.mockResolvedValue({ data: { items: [venue], total: 1 }, error: null });
}

describe('HOS-2277 / HOS-2278 public group and birthday fields', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        grantKeys();
        mockFindEnabled.mockImplementation(
            async ({ venueIds }: { venueIds: readonly string[] }) => new Set(venueIds)
        );
        mockFindGroupEnabled.mockImplementation(
            async ({ venueIds }: { venueIds: readonly string[] }) => new Set(venueIds)
        );
        mockFindBenefits.mockImplementation(
            async ({ venueIds }: { venueIds: readonly string[] }) =>
                new Map(venueIds.map((id) => [id, { ...BENEFIT_ROW, venueId: id }]))
        );
    });

    it.each(
        READS
    )('%s offers groups and the birthday sign to an entitled owner with both switches on', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.groupReservationsEnabled).toBe(true);
        expect(venue?.birthdayBenefit).toEqual(PUBLIC_SIGN);
    });

    it.each(
        READS
    )('%s carries NOTHING of the owner or the row inside the sign', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));

        // Act
        // (The route factory is mocked, so the venue fixture's own `ownerId` is not
        // stripped by the response schema: the sign is what must be clean.)
        const [venue] = await venues(target, url);
        const text = JSON.stringify(venue?.birthdayBenefit);

        // Assert
        expect(Object.keys(venue?.birthdayBenefit as object).sort()).toEqual([
            'description',
            'minPartySize',
            'requiresId',
            'title',
            'validWeekdays'
        ]);
        expect(text).not.toContain(OWNER_GROUP);
        expect(text).not.toContain(BENEFIT_ROW.id);
        expect(text).not.toContain('isActive');
    });

    it.each(
        READS
    )('%s is false and null for an owner whose plan lacks the group key, without asking the switches', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_RESERVATIONS_ONLY));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(true);
        expect(venue?.groupReservationsEnabled).toBe(false);
        expect(venue?.birthdayBenefit).toBeNull();
        expect(mockFindGroupEnabled).not.toHaveBeenCalled();
        expect(mockFindBenefits).not.toHaveBeenCalled();
    });

    it.each(
        READS
    )('%s is false and null for an owner with no plan at all', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_FREE));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.groupReservationsEnabled).toBe(false);
        expect(venue?.birthdayBenefit).toBeNull();
    });

    it.each(
        READS
    )('%s has no sign when the benefit is inactive, but groups stay on', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindBenefits.mockResolvedValue(new Map());

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.birthdayBenefit).toBeNull();
        expect(venue?.groupReservationsEnabled).toBe(true);
    });

    it.each(
        READS
    )('%s never publishes a row the projection refuses (inactive or deleted)', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindBenefits.mockResolvedValue(
            new Map([[VENUE_ID, { ...BENEFIT_ROW, isActive: false }]])
        );

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.birthdayBenefit).toBeNull();
    });

    it.each(
        READS
    )('%s has groups false when the venue does not allow groups, and keeps the sign', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindGroupEnabled.mockResolvedValue(new Set());

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.groupReservationsEnabled).toBe(false);
        expect(venue?.reservationsEnabled).toBe(true);
        expect(venue?.birthdayBenefit).toEqual(PUBLIC_SIGN);
    });

    it.each(
        READS
    )('%s has groups false while reservations are paused, and keeps the sign', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindEnabled.mockResolvedValue(new Set());

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.reservationsEnabled).toBe(false);
        expect(venue?.groupReservationsEnabled).toBe(false);
        expect(venue?.birthdayBenefit).toEqual(PUBLIC_SIGN);
        expect(mockFindGroupEnabled).not.toHaveBeenCalled();
    });

    it.each(
        READS
    )('%s fails closed when the group switch lookup throws, keeping the sign', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindGroupEnabled.mockRejectedValue(new Error('db down'));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.groupReservationsEnabled).toBe(false);
        expect(venue?.birthdayBenefit).toEqual(PUBLIC_SIGN);
    });

    it.each(
        READS
    )('%s fails closed when the benefit lookup throws, keeping groups', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockFindBenefits.mockRejectedValue(new Error('db down'));

        // Act
        const [venue] = await venues(target, url);

        // Assert
        expect(venue?.birthdayBenefit).toBeNull();
        expect(venue?.groupReservationsEnabled).toBe(true);
    });

    it.each(
        READS
    )('%s fails closed and is no-store when the effective set cannot be read', async (_n, target, url) => {
        // Arrange
        serve(makeVenue(OWNER_GROUP));
        mockReadEffectiveSet.mockRejectedValue(new Error('billing unavailable'));

        // Act
        const res = await response(target, url);
        const payload = (await res.json()).data;
        const venue = Array.isArray(payload.items) ? payload.items[0] : payload;

        // Assert
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(venue.groupReservationsEnabled).toBe(false);
        expect(venue.birthdayBenefit).toBeNull();
    });

    it.each([
        ['list', LIST, '/'],
        ['getByDestination', BY_DEST, `/destination/${DEST_ID}`]
    ] as const)('%s decides each item by its own owner with ONE query per concern', async (_n, target, url) => {
        // Arrange
        mockSearch.mockResolvedValue({
            data: {
                items: [
                    makeVenue(OWNER_FREE, VENUE_ID),
                    makeVenue(OWNER_GROUP, VENUE_ID_2),
                    makeVenue(OWNER_RESERVATIONS_ONLY, VENUE_ID_3)
                ],
                total: 3
            },
            error: null
        });

        // Act
        const items = await venues(target, url);

        // Assert
        expect(items.map((item) => item.groupReservationsEnabled)).toEqual([false, true, false]);
        expect(items.map((item) => item.birthdayBenefit)).toEqual([null, PUBLIC_SIGN, null]);
        expect(mockFindGroupEnabled).toHaveBeenCalledTimes(1);
        expect(mockFindGroupEnabled).toHaveBeenCalledWith({ venueIds: [VENUE_ID_2] });
        expect(mockFindBenefits).toHaveBeenCalledTimes(1);
        expect(mockFindBenefits).toHaveBeenCalledWith({ venueIds: [VENUE_ID_2] });
    });

    it('is kept by the public venue schema, which does not strip it', () => {
        // Act
        const shape = VenuePublicSchema.shape;

        // Assert
        expect(shape.groupReservationsEnabled).toBeDefined();
        expect(shape.birthdayBenefit).toBeDefined();
    });
});
