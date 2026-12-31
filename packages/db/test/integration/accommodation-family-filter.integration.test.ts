/**
 * The family filter, the price order and the unit summary of a result page (HOS-55 U6.3).
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { Client } from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    findUnitSummariesForPage,
    MAX_UNIT_GROUP_SUMMARIES
} from '../../src/models/accommodation/unit-group-summaries.ts';
import { accommodations } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import {
    block,
    listingValues,
    type SeededOwner,
    searchIds,
    seedComplex,
    seedOwner
} from './support/accommodation-units.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(async () => {
    await closeTestPool();
});

/** Sets the price column of a listing, in pesos: the "From" of a complex. */
async function setPrice(tx: DrizzleClient, id: string, price: number): Promise<void> {
    await tx
        .update(accommodations)
        .set({ price: { price, currency: 'ARS' } } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, id));
}

/** Inserts a published common listing for 4 people. */
async function seedCommon(tx: DrizzleClient, owner: SeededOwner, price: number): Promise<string> {
    const [row] = await tx
        .insert(accommodations)
        .values({
            ...listingValues(owner),
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            extraInfo: { capacity: 4, bedrooms: 1, bathrooms: 1 }
        } as typeof accommodations.$inferInsert)
        .returning({ id: accommodations.id });
    if (!row) throw new Error('Failed to insert listing');
    await setPrice(tx, row.id, price);
    return row.id;
}

/** One listing of each family: common 60.000, complex 50.000, hotel 70.000. */
async function seedOneOfEach(tx: DrizzleClient) {
    const owner = await seedOwner({ db: tx });
    const common = await seedCommon(tx, owner, 60_000);
    const { id: complex } = await seedComplex({ tx, owner, groups: [{ capacity: 4 }] });
    const { id: hotel } = await seedComplex({
        tx,
        owner,
        family: 'HOTEL',
        groups: [{ capacity: 2, priceMinor: 7_000_000 }]
    });
    await setPrice(tx, complex, 50_000);
    await setPrice(tx, hotel, 70_000);
    return { owner, common, complex, hotel };
}

describe('family filter (AC-11.5)', () => {
    it('SINGLE brings common listings, MULTI complexes and hotels, absent the three', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, common, complex, hotel } = await seedOneOfEach(tx);

            const single = await searchIds({ tx, owner, params: { family: 'SINGLE' } });
            const multi = await searchIds({ tx, owner, params: { family: 'MULTI' } });
            const all = await searchIds({ tx, owner, params: {} });

            expect(single).toEqual([common]);
            expect([...multi].sort()).toEqual([complex, hotel].sort());
            expect([...all].sort()).toEqual([common, complex, hotel].sort());
        });
    });

    it('narrows together with the other filters', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, common, complex } = await seedOneOfEach(tx);
            const filters = { minGuests: 4, maxPrice: 65_000 };

            const single = await searchIds({ tx, owner, params: { ...filters, family: 'SINGLE' } });
            const multi = await searchIds({ tx, owner, params: { ...filters, family: 'MULTI' } });

            expect(single).toEqual([common]);
            expect(multi).toEqual([complex]);
        });
    });

    it('also narrows when an owner reads drafts, where no unit condition applies', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, common } = await seedOneOfEach(tx);

            const ids = await searchIds({
                tx,
                owner,
                params: { family: 'SINGLE' },
                publishedOnly: false
            });

            expect(ids).toEqual([common]);
        });
    });
});

describe('price order (AC-11.7)', () => {
    it('places complexes and hotels by their "From" among common listings', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, common, complex, hotel } = await seedOneOfEach(tx);

            const asc = await searchIds({
                tx,
                owner,
                params: { sorts: [{ field: 'price', order: 'asc' }] }
            });
            const desc = await searchIds({
                tx,
                owner,
                params: { sorts: [{ field: 'price', order: 'desc' }] }
            });

            expect(asc).toEqual([complex, common, hotel]);
            expect(desc).toEqual([hotel, common, complex]);
        });
    });
});

describe('findUnitSummariesForPage', () => {
    it('brings the first 3 groups with an operative unit, in order and in pesos', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            // Inserted out of order on purpose: only `sortOrder` decides.
            const { id } = await seedComplex({
                tx,
                owner,
                groups: [
                    { name: 'Fifth', sortOrder: 5, capacity: 2 },
                    { name: 'Third', sortOrder: 3, capacity: 2, units: 2 },
                    { name: 'Dorm', sortOrder: 2, capacity: 6, saleMode: 'BED' },
                    { name: 'First', sortOrder: 1, capacity: 2, priceMinor: 1_250_050 },
                    { name: 'Fourth', sortOrder: 4, capacity: 2 },
                    { name: 'Only drafts', sortOrder: 0, unit: { status: 'DRAFT' } },
                    { name: 'Only in repair', sortOrder: 0, unit: { outOfService: true } },
                    { name: 'Deleted', sortOrder: 0, deletedAt: new Date() },
                    {
                        name: 'Only stored',
                        sortOrder: 0,
                        unit: { status: 'STORED', storedAt: new Date() }
                    }
                ]
            });

            const summaries = await findUnitSummariesForPage({
                accommodationIds: [id],
                params: {},
                tx
            });

            expect(MAX_UNIT_GROUP_SUMMARIES).toBe(3);
            // `toStrictEqual`: a closed list of fields, with nothing internal.
            expect(summaries.get(id)).toStrictEqual({
                unitCount: 6,
                unitGroupSummaries: [
                    { name: 'First', price: 12_500.5, saleMode: 'UNIT' },
                    { name: 'Dorm', price: 50_000, saleMode: 'BED' },
                    { name: 'Third', price: 50_000, saleMode: 'UNIT' }
                ],
                fromPriceSaleMode: 'UNIT',
                matchedPlaces: 16
            });
        });
    });

    it('says how the cheapest group is sold, also when the card does not show that group', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const saleModeOf = async (groups: Parameters<typeof seedComplex>[0]['groups']) => {
                const { id } = await seedComplex({ tx, owner, groups });
                const page = await findUnitSummariesForPage({
                    accommodationIds: [id],
                    params: {},
                    tx
                });
                return page.get(id)?.fromPriceSaleMode;
            };
            const dorm = { capacity: 6, saleMode: 'BED', sortOrder: 9 } as const;
            const rooms = [1, 2, 3].map((sortOrder) => ({ capacity: 2, sortOrder }));

            expect(await saleModeOf([...rooms, { ...dorm, priceMinor: 1_800_000 }])).toBe('BED');
            // The same price: a whole unit is what "From" can promise.
            expect(await saleModeOf([dorm, { capacity: 2, sortOrder: 10 }])).toBe('UNIT');
            // A cheaper dorm that nobody can book does not set the price.
            expect(
                await saleModeOf([
                    ...rooms,
                    { ...dorm, priceMinor: 1_800_000, unit: { outOfService: true } }
                ])
            ).toBe('UNIT');
        });
    });

    it('AC-11.12: 12 units for 4 say 48 places for 20 people, and 49 do not match', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({ tx, owner, groups: [{ capacity: 4, units: 12 }] });

            const summaries = await findUnitSummariesForPage({
                accommodationIds: [id],
                params: { minGuests: 20 },
                tx
            });

            expect(await searchIds({ tx, owner, params: { minGuests: 20 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { minGuests: 49 } })).toEqual([]);
            expect(summaries.get(id)).toMatchObject({ unitCount: 12, matchedPlaces: 48 });
        });
    });

    it('matchedPlaces is the sum of the filter with dates and price; unitCount is not', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id, groups } = await seedComplex({
                tx,
                owner,
                groups: [
                    { capacity: 4, units: 3 },
                    { capacity: 6, units: 2, priceMinor: 9_000_000 }
                ]
            });
            await block({
                tx,
                owner,
                accommodationId: id,
                unitId: groups[0]?.unitIds[0],
                days: ['2027-01-11']
            });
            const params = {
                maxPrice: 60_000,
                checkIn: new Date('2027-01-10'),
                checkOut: new Date('2027-01-12')
            };

            const summaries = await findUnitSummariesForPage({
                accommodationIds: [id],
                params,
                tx
            });

            expect(summaries.get(id)).toMatchObject({ unitCount: 5, matchedPlaces: 8 });
            // The filter agrees at the exact limit: 8 people match and 9 do not.
            expect(await searchIds({ tx, owner, params: { ...params, minGuests: 8 } })).toEqual([
                id
            ]);
            expect(await searchIds({ tx, owner, params: { ...params, minGuests: 9 } })).toEqual([]);
        });
    });

    it('reads a whole page in one statement, and none without complexes', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const ids: string[] = [];
            for (let index = 0; index < 4; index += 1) {
                const { id } = await seedComplex({
                    tx,
                    owner,
                    groups: [{ capacity: index + 1 }, { capacity: 2 }]
                });
                ids.push(id);
            }
            const query = vi.spyOn(Client.prototype, 'query');

            const page = await findUnitSummariesForPage({ accommodationIds: ids, params: {}, tx });
            const statementsOfThePage = query.mock.calls.length;
            const empty = await findUnitSummariesForPage({ accommodationIds: [], params: {}, tx });

            expect(ids.map((id) => page.get(id)?.matchedPlaces)).toEqual([3, 4, 5, 6]);
            expect(statementsOfThePage).toBe(1);
            expect(empty.size).toBe(0);
            expect(query).toHaveBeenCalledTimes(1);
        });
    });
});
