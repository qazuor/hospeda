/**
 * HOS-55 U6.3: the unit summary of the complexes and hotels in the public list. The handler asks
 * for it once per page with the params of the search, never for a page of common listings, and
 * does not hide a failure. The real queries run in
 * `test/integration/accommodation/list-unit-summaries.test.ts`.
 */
import { AccommodationSearchHttpSchema } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const mocks = vi.hoisted(() => ({
    search: vi.fn(),
    summaries: vi.fn(),
    quickAmenities: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    AccommodationService: vi.fn().mockImplementation(function () {
        return { search: mocks.search };
    })
}));

vi.mock('@repo/db', async (importActual) => ({
    ...(await importActual<typeof import('@repo/db')>()),
    ownerPromotionTouristModel: {
        findAccommodationPromotionPresence: vi.fn().mockResolvedValue(new Map())
    },
    findUnitSummariesForPage: mocks.summaries
}));

vi.mock('../../../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodationPage: vi.fn(async ({ listings }: { listings: unknown[] }) => ({
        items: listings,
        aiChatByOwner: new Map()
    }))
}));

vi.mock('../../../../src/utils/actor', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../src/utils/actor')>();
    return { ...actual, getActorFromContext: vi.fn(() => actual.createGuestActor()) };
});

vi.mock('../../../../src/routes/accommodation/public/quick-amenity-resolver', () => ({
    resolveQuickAmenityFlags: mocks.quickAmenities
}));

vi.mock('../../../../src/utils/route-factory', () => ({
    createPublicListRoute: (options: {
        path: string;
        handler: (c: unknown, p: unknown, b: unknown, query: unknown) => Promise<object>;
    }) => {
        const app = new Hono<AppBindings>();
        app.get(options.path, async (c) =>
            c.json(
                await options.handler(
                    c,
                    {},
                    undefined,
                    AccommodationSearchHttpSchema.parse(c.req.query())
                )
            )
        );
        return app;
    }
}));

const SUMMARY = {
    unitCount: 12,
    unitGroupSummaries: [{ name: 'Cabaña para 4', price: 50_000, saleMode: 'UNIT' }],
    fromPriceSaleMode: 'UNIT',
    matchedPlaces: 48
};
const COMMON = { id: 'common', ownerId: 'o', family: 'SINGLE', unitNoun: null };
const COMPLEX = { id: 'complex', ownerId: 'o', family: 'COMPLEX', unitNoun: 'CABIN' };
const HOTEL = { id: 'hotel', ownerId: 'o', family: 'HOTEL', unitNoun: 'ROOM' };

async function requestList(items: readonly object[], query = '') {
    mocks.search.mockResolvedValue({ data: { items, total: items.length } });
    const { publicListAccommodationsRoute } = await import(
        '../../../../src/routes/accommodation/public/list'
    );
    return publicListAccommodationsRoute.request(`/${query}`);
}

describe('public list — unit summaries (HOS-55)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.quickAmenities.mockResolvedValue([]);
        mocks.summaries.mockResolvedValue(
            new Map([
                ['complex', SUMMARY],
                ['hotel', { ...SUMMARY, matchedPlaces: 4 }]
            ])
        );
    });

    it('reads the complexes and hotels of the page in one call, without the common ones', async () => {
        const res = await requestList([COMMON, COMPLEX, HOTEL]);
        const { items } = (await res.json()) as { items: Record<string, unknown>[] };

        expect(mocks.summaries).toHaveBeenCalledTimes(1);
        expect(mocks.summaries.mock.calls[0]?.[0].accommodationIds).toEqual(['complex', 'hotel']);
        expect(items[1]).toMatchObject({ family: 'COMPLEX', unitNoun: 'CABIN', ...SUMMARY });
        expect(items[2]).toMatchObject({ family: 'HOTEL', unitNoun: 'ROOM', matchedPlaces: 4 });
    });

    it('a page of common listings asks for nothing and carries no unit field', async () => {
        const res = await requestList([COMMON]);
        const { items } = (await res.json()) as { items: Record<string, unknown>[] };

        expect(mocks.summaries).not.toHaveBeenCalled();
        expect(Object.keys(items[0] ?? {}).sort()).toEqual([
            'hasAiChat',
            'hasFreePromotion',
            'hasVipPromotion',
            'id',
            'isFeatured',
            'ownerId'
        ]);
    });

    it('sums with the same params as the search, resolved amenities included', async () => {
        mocks.quickAmenities.mockResolvedValue([['pool-id']]);

        await requestList(
            [COMPLEX],
            '?family=multi&minGuests=20&maxPrice=60000&checkIn=2027-01-10&checkOut=2027-01-12'
        );

        const searched = mocks.search.mock.calls[0]?.[1];
        const summed = mocks.summaries.mock.calls[0]?.[0].params;
        const expected = {
            family: 'MULTI',
            minGuests: 20,
            maxPrice: 60_000,
            checkIn: new Date('2027-01-10'),
            checkOut: new Date('2027-01-12'),
            anyAmenityGroups: [['pool-id']]
        };
        expect(searched).toMatchObject(expected);
        expect(summed).toMatchObject(expected);
    });

    it('a failed read fails the list instead of showing a complex as a common listing', async () => {
        mocks.summaries.mockRejectedValue(new Error('db down'));

        const res = await requestList([COMPLEX]);

        expect(res.status).toBe(500);
    });
});
