/**
 * HOS-3128: the venue and experience comparison endpoints.
 *
 * They reuse the accommodation gate (same `can_compare_accommodations` key and
 * `max_compare_items` limit, read from the catalog effective set), so a tourist
 * on the 2-item floor plan and one on the 5-item VIP plan are bounded by DATA,
 * not by a number in these routes.
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { compareExperiencesRoute } from '../../src/routes/experience/protected/compare';
import { compareVenuesRoute } from '../../src/routes/venue/protected/compare';
import type { AppBindings } from '../../src/types';
import { loadComparableListings } from '../../src/utils/listing-compare';

const USERS = {
    vip: '11111111-1111-4111-8111-111111111111',
    floor2: '22222222-2222-4222-8222-222222222222',
    none: '33333333-3333-4333-8333-333333333333'
} as const;
const A = '44444444-4444-4444-8444-444444444444';
const B = '55555555-5555-4555-8555-555555555555';
const C = '66666666-6666-4666-8666-666666666666';

const mocks = vi.hoisted(() => ({
    effectiveSet: vi.fn(),
    venueGetById: vi.fn(),
    experienceGetById: vi.fn()
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueService: class {
            getById = mocks.venueGetById;
        },
        ExperienceService: class {
            getById = mocks.experienceGetById;
        }
    };
});
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../src/utils/listing-catalog-relations', () => ({
    fetchVenueAmenities: vi.fn(async () => []),
    fetchVenueFeatures: vi.fn(async () => []),
    fetchExperienceAmenities: vi.fn(async () => []),
    fetchExperienceFeatures: vi.fn(async () => [])
}));
vi.mock('../../src/utils/public-listing-projector', () => ({
    projectPublicListings: vi.fn(async ({ listings }: { listings: unknown[] }) => listings)
}));

const entries: Record<string, [string, number][]> = {
    [USERS.vip]: [
        ['can_compare_accommodations', 1],
        ['max_compare_items', 5]
    ],
    [USERS.floor2]: [
        ['can_compare_accommodations', 1],
        ['max_compare_items', 2]
    ],
    [USERS.none]: []
};

function makeApp(route: Hono<AppBindings>, userId: string): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: userId,
            roles: [RoleEnum.USER],
            permissions: Object.values(PermissionEnum),
            emailVerified: true
        });
        return next();
    });
    app.route('/case', route);
    return app;
}

async function post(route: Hono<AppBindings>, userId: string, ids: readonly string[]) {
    return makeApp(route, userId).request('/case/compare', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            accept: 'application/json'
        },
        body: JSON.stringify({ ids })
    });
}

const venue = (id: string) => ({
    id,
    slug: `venue-${id.slice(0, 4)}`,
    name: `Venue ${id.slice(0, 4)}`,
    summary: 'A venue summary long enough to pass',
    type: 'RESTAURANT',
    priceRange: 'MID',
    averageRating: 4,
    reviewsCount: 2,
    isFeatured: false,
    ownerId: '77777777-7777-4777-8777-777777777777'
});
const experience = (id: string) => ({
    id,
    slug: `exp-${id.slice(0, 4)}`,
    name: `Experience ${id.slice(0, 4)}`,
    summary: 'An experience summary long enough',
    type: 'EXCURSION',
    priceFrom: 100000,
    priceUnit: 'per_person',
    isPriceOnRequest: false,
    durationMinutes: 120,
    averageRating: 5,
    reviewsCount: 1,
    isFeatured: false,
    ownerId: '77777777-7777-4777-8777-777777777777'
});

beforeEach(() => {
    vi.clearAllMocks();
    mocks.effectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: (vertical === VerticalEnum.TOURIST ? (entries[userId] ?? []) : []).map(
                    ([key, value]) => ({ key, value, strategy: 'MAX' as const })
                )
            })
    );
    mocks.venueGetById.mockImplementation(async (_actor: unknown, id: string) => ({
        data: venue(id)
    }));
    mocks.experienceGetById.mockImplementation(async (_actor: unknown, id: string) => ({
        data: experience(id)
    }));
});

describe.each([
    {
        label: 'venue',
        route: compareVenuesRoute,
        read: () => mocks.venueGetById,
        extraField: 'priceRange'
    },
    {
        label: 'experience',
        route: compareExperiencesRoute,
        read: () => mocks.experienceGetById,
        extraField: 'durationMinutes'
    }
])('POST /protected/{vertical}/compare (HOS-3128)', ({ label, route, read, extraField }) => {
    it(`${label}: answers 403 ENTITLEMENT_REQUIRED before reading any listing`, async () => {
        const response = await post(route, USERS.none, [A, B]);

        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
            error: {
                code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
                details: { entitlementKey: 'can_compare_accommodations' }
            }
        });
        expect(read()).not.toHaveBeenCalled();
    });

    it(`${label}: the cap is the catalog limit of the plan (2 for the floor, 5 for VIP)`, async () => {
        const floorDenied = await post(route, USERS.floor2, [A, B, C]);
        const floorOk = await post(route, USERS.floor2, [A, B]);
        const vipOk = await post(route, USERS.vip, [A, B, C]);

        expect(floorDenied.status).toBe(403);
        expect(await floorDenied.json()).toMatchObject({
            error: {
                code: ServiceErrorCode.LIMIT_REACHED,
                details: { limitKey: 'max_compare_items', maxAllowed: 2 }
            }
        });
        expect(floorOk.status).toBe(200);
        expect(vipOk.status).toBe(200);
    });

    it(`${label}: returns the comparison attributes in the requested order and strips the owner`, async () => {
        const response = await post(route, USERS.vip, [B, A]);

        expect(response.status).toBe(200);
        const body = (await response.json()) as { data: { items: Record<string, unknown>[] } };
        expect(body.data.items.map((item) => item.id)).toEqual([B, A]);
        expect(body.data.items[0]).toHaveProperty(extraField);
        expect(body.data.items[0]).not.toHaveProperty('ownerId');
    });

    it(`${label}: omits a listing the actor cannot view instead of failing`, async () => {
        read().mockImplementation(async (_actor: unknown, id: string) =>
            id === B
                ? { error: { code: ServiceErrorCode.NOT_FOUND, message: 'gone' } }
                : { data: label === 'venue' ? venue(id) : experience(id) }
        );

        const response = await post(route, USERS.vip, [A, B]);

        expect(response.status).toBe(200);
        const body = (await response.json()) as { data: { items: { id: string }[] } };
        expect(body.data.items.map((item) => item.id)).toEqual([A]);
    });

    it(`${label}: rejects fewer than two ids at the shape check`, async () => {
        const response = await post(route, USERS.vip, [A]);

        expect(response.status).toBe(400);
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });
});

describe('loadComparableListings', () => {
    it('collapses duplicate ids and rethrows non-visibility failures', async () => {
        const read = vi.fn(async (id: string) => ({ data: { id } }));
        const items = await loadComparableListings({
            ids: [A, B, A],
            read,
            project: async (entity: { id: string }) => entity.id
        });

        expect(items).toEqual([A, B]);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(
            loadComparableListings({
                ids: [A],
                read: async () => ({
                    error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
                }),
                project: async () => 'x'
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.INTERNAL_ERROR });
    });
});
