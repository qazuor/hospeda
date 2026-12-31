/**
 * HOS-4047 (AC-19.1): the admin list accepts `family` next to `page` and `pageSize`, and says the
 * category and the units of each complex or hotel. The real query runs in
 * `test/integration/accommodation/admin-list-family.test.ts`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { ACTOR_ID, actorHeaders } from '../accommodation-route-fixtures';

const mocks = vi.hoisted(() => ({
    adminList: vi.fn(),
    adminGetById: vi.fn(),
    summaries: vi.fn(),
    ready: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    findAccommodationsWithReadyUnit: mocks.ready,
    AccommodationService: vi.fn().mockImplementation(function () {
        return { adminList: mocks.adminList, adminGetById: mocks.adminGetById };
    })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    ...(await import('../route-db-stubs')).createEmptyReadDbStub(),
    findUnitSummariesForPage: mocks.summaries
}));

const BASE = '/api/v1/admin/accommodations';
const row = (n: number, fields: object) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    slug: `listing-${n}`,
    name: `Listing ${n}`,
    type: 'HOTEL',
    summary: 'A listing for the admin list.',
    description: 'A listing for the tests of the admin list and its category filter.',
    destinationId: '22222222-2222-4222-8222-222222222222',
    ownerId: ACTOR_ID,
    publicationStatus: 'PUBLISHED',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    createdById: ACTOR_ID,
    updatedById: ACTOR_ID,
    ...fields
});
const COMMON = row(1, { family: 'SINGLE', unitNoun: null });
const COMPLEX = row(2, { family: 'COMPLEX', unitNoun: 'CABIN' });
const HOTEL = row(3, { family: 'HOTEL', unitNoun: 'ROOM' });

describe('admin accommodations by category (HOS-55)', () => {
    let app: AppOpenAPI;

    const request = async (path: string) => {
        const res = await app.request(`${BASE}${path}`, {
            headers: actorHeaders({
                role: 'ADMIN',
                permissions: ['access.panelAdmin', 'accommodation.viewAll']
            })
        });
        const body = (await res.json()) as { data?: Record<string, unknown> };
        return { status: res.status, data: body.data ?? {} };
    };
    const list = async (query = '') => {
        const { status, data } = await request(query);
        return { status, items: (data.items ?? []) as Record<string, unknown>[] };
    };

    beforeAll(() => {
        app = initApp();
    });
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.adminList.mockResolvedValue({ data: { items: [COMMON], total: 1 } });
        mocks.summaries.mockResolvedValue(
            new Map([
                [
                    COMPLEX.id,
                    {
                        unitCount: 12,
                        unitGroupSummaries: [],
                        fromPriceSaleMode: null,
                        matchedPlaces: 48
                    }
                ],
                [
                    HOTEL.id,
                    {
                        unitCount: 0,
                        unitGroupSummaries: [],
                        fromPriceSaleMode: null,
                        matchedPlaces: 0
                    }
                ]
            ])
        );
        mocks.ready.mockResolvedValue(new Set([COMPLEX.id]));
    });

    it('passes the category to the search with page and pageSize', async () => {
        const { status } = await list('?family=COMPLEX&page=2&pageSize=10');

        expect(status).toBe(200);
        expect(mocks.adminList.mock.calls[0]?.[1]).toMatchObject({
            family: 'COMPLEX',
            page: 2,
            pageSize: 10
        });
    });

    it.each(['MULTI', 'complex', 'CABIN'])('rejects family=%s with a 400', async (family) => {
        expect((await list(`?family=${family}`)).status).toBe(400);
        expect(mocks.adminList).not.toHaveBeenCalled();
    });

    it('says the category and units of the complexes and hotels, with one read per page', async () => {
        mocks.adminList.mockResolvedValue({
            data: { items: [COMMON, COMPLEX, HOTEL], total: 3 }
        });

        const { items } = await list();

        expect(mocks.summaries).toHaveBeenCalledTimes(1);
        expect(mocks.summaries.mock.calls[0]?.[0].accommodationIds).toEqual([COMPLEX.id, HOTEL.id]);
        expect(items[1]).toMatchObject({ family: 'COMPLEX', unitNoun: 'CABIN', unitCount: 12 });
        expect(items[2]).toMatchObject({ family: 'HOTEL', unitNoun: 'ROOM', unitCount: 0 });
        expect(items[1]).not.toHaveProperty('matchedPlaces');
    });

    it('leaves a common listing as it was, in the list and in the detail', async () => {
        mocks.adminGetById.mockResolvedValue({ data: COMMON });

        const [item] = (await list()).items;
        const { data: detail } = await request(`/${COMMON.id}`);

        expect(mocks.adminList.mock.calls[0]?.[1]).not.toHaveProperty('family');
        for (const listing of [item, detail]) {
            expect(listing).toHaveProperty('id', COMMON.id);
            for (const field of ['family', 'unitNoun', 'unitCount', 'hasReadyUnit']) {
                expect(listing).not.toHaveProperty(field);
            }
        }
        expect(mocks.summaries).not.toHaveBeenCalled();
        expect(mocks.ready).not.toHaveBeenCalled();
    });

    it.each([
        ['a complex', COMPLEX, { family: 'COMPLEX', unitCount: 12, hasReadyUnit: true }],
        ['a hotel', HOTEL, { family: 'HOTEL', unitCount: 0, hasReadyUnit: false }]
    ])('the detail of %s says its units and whether one is ready', async (_name, listing, expected) => {
        mocks.adminGetById.mockResolvedValue({ data: listing });

        const { status, data } = await request(`/${listing.id}`);

        expect(status).toBe(200);
        expect(data).toMatchObject(expected);
    });

    it('fails when the units cannot be read, instead of showing a complex without them', async () => {
        mocks.adminList.mockResolvedValue({ data: { items: [COMPLEX], total: 1 } });
        mocks.summaries.mockRejectedValue(new Error('db down'));

        expect((await list()).status).toBe(500);
    });
});
