/**
 * Search of complexes and hotels by the units they add up to (HOS-55 U6.2).
 *
 * One case per acceptance criterion of US-11. Every search goes through the three
 * readers that share the WHERE builder, so the page and its total cannot disagree.
 */
import type { AccommodationSearchInput } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { buildMatchedPlacesExpression } from '../../src/models/accommodation/unit-group-match-clause.ts';
import {
    accommodationOccupancy,
    accommodations,
    amenities,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import {
    listingValues,
    type SeededOwner,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const model = new AccommodationModel();

afterAll(async () => {
    await closeTestPool();
});

type GroupSeed = Omit<Partial<Parameters<typeof seedGroup>[0]>, 'db' | 'accommodationId'> & {
    readonly units?: number;
    readonly unit?: Omit<
        Partial<Parameters<typeof seedUnit>[0]>,
        'db' | 'accommodationId' | 'unitGroupId'
    >;
};

interface SeededGroup {
    readonly groupId: string;
    readonly unitIds: readonly string[];
}

/** Inserts a complex (published by default) with its groups and units. */
async function seedComplex({
    tx,
    owner,
    groups,
    status = PublicationStatusEnum.PUBLISHED,
    family = 'COMPLEX'
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly groups: readonly GroupSeed[];
    readonly status?: PublicationStatusEnum;
    readonly family?: 'COMPLEX' | 'HOTEL';
}): Promise<{ readonly id: string; readonly groups: readonly SeededGroup[] }> {
    const id = await seedListing({ db: tx, owner, family });
    await tx
        .update(accommodations)
        .set({ publicationStatus: status })
        .where(eq(accommodations.id, id));
    const seeded: SeededGroup[] = [];
    for (const { units = 1, unit, ...values } of groups) {
        const groupId = await seedGroup({
            db: tx,
            accommodationId: id,
            priceMinor: 5_000_000,
            ...values
        });
        const unitIds: string[] = [];
        for (let index = 0; index < units; index += 1) {
            unitIds.push(
                await seedUnit({
                    db: tx,
                    accommodationId: id,
                    unitGroupId: groupId,
                    status: 'PUBLISHED',
                    ...unit
                })
            );
        }
        seeded.push({ groupId, unitIds });
    }
    return { id, groups: seeded };
}

/** Blocks the given days of a unit. */
async function block({
    tx,
    owner,
    accommodationId,
    unitId,
    days
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly accommodationId: string;
    readonly unitId: string | undefined;
    readonly days: readonly string[];
}): Promise<void> {
    if (!unitId) throw new Error('missing unit');
    await tx.insert(accommodationOccupancy).values(
        days.map((date) => ({
            accommodationId,
            unitId,
            date,
            source: 'MANUAL' as const,
            createdById: owner.ownerId
        }))
    );
}

/** Inserts an amenity and returns its id. */
async function seedAmenity(tx: DrizzleClient): Promise<string> {
    const [row] = await tx
        .insert(amenities)
        .values({ slug: `hos55-${crypto.randomUUID()}`, type: 'GENERAL_APPLIANCES' })
        .returning({ id: amenities.id });
    if (!row) throw new Error('Failed to insert amenity');
    return row.id;
}

/** Runs the three readers, checks that they agree, and returns the ids in order. */
async function searchIds({
    tx,
    owner,
    params,
    publishedOnly = true
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly params: Partial<AccommodationSearchInput>;
    readonly publishedOnly?: boolean;
}): Promise<readonly string[]> {
    const input = {
        ...params,
        destinationId: owner.destinationId,
        page: 1,
        pageSize: 50,
        publishedOnly
    } as AccommodationSearchInput & { publishedOnly: boolean };
    const plain = await model.search(input, tx);
    const related = await model.searchWithRelations(input, tx);
    const { count } = await model.countByFilters(input, tx);
    const ids = plain.items.map((item) => item.id);
    expect(related.items.map((item) => item.id)).toEqual(ids);
    expect([plain.total, related.total, count]).toEqual([ids.length, ids.length, ids.length]);
    return ids;
}

const STAY = { checkIn: new Date('2027-01-10'), checkOut: new Date('2027-01-12') } as const;

describe('search of complexes by their units (HOS-55)', () => {
    it('AC-11.1: an expensive large unit adds no places to a cheap small one', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                groups: [
                    { capacity: 6, priceMinor: 9_000_000 },
                    { capacity: 2, priceMinor: 4_000_000 }
                ]
            });

            expect(
                await searchIds({ tx, owner, params: { minGuests: 6, maxPrice: 50_000 } })
            ).toEqual([]);
            // Each bound is inclusive and in pesos.
            expect(
                await searchIds({ tx, owner, params: { minGuests: 6, maxPrice: 90_000 } })
            ).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { maxPrice: 39_999 } })).toEqual([]);
            expect(await searchIds({ tx, owner, params: { minPrice: 90_000 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { minPrice: 90_001 } })).toEqual([]);
        });
    });

    it('AC-11.2: an amenity belongs to the group, or to the whole place', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const pool = await seedAmenity(tx);
            const heatedPool = await seedAmenity(tx);
            const { id, groups } = await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 4 }, { capacity: 6 }]
            });
            await tx
                .insert(rAccommodationUnitGroupAmenity)
                .values({ unitGroupId: groups[0]?.groupId ?? '', amenityId: pool });
            const all = { minGuests: 6, amenities: [pool] };
            const any = { minGuests: 6, anyAmenityGroups: [[heatedPool, pool]] };

            expect(await searchIds({ tx, owner, params: all })).toEqual([]);
            expect(await searchIds({ tx, owner, params: any })).toEqual([]);
            expect(await searchIds({ tx, owner, params: { ...all, minGuests: 4 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { ...any, minGuests: 4 } })).toEqual([id]);

            await tx.insert(rAccommodationAmenity).values({ accommodationId: id, amenityId: pool });

            expect(await searchIds({ tx, owner, params: all })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: any })).toEqual([id]);
            // One amenity of the place plus one of the group; and both are required.
            const mixed = { amenities: [pool, heatedPool] };
            expect(await searchIds({ tx, owner, params: mixed })).toEqual([]);
            await tx
                .insert(rAccommodationUnitGroupAmenity)
                .values({ unitGroupId: groups[1]?.groupId ?? '', amenityId: heatedPool });
            expect(await searchIds({ tx, owner, params: { ...mixed, minGuests: 6 } })).toEqual([
                id
            ]);
            // An active toggle without catalog rows matches nothing.
            expect(await searchIds({ tx, owner, params: { anyAmenityGroups: [[]] } })).toEqual([]);
        });
    });

    it('AC-11.3: nights split between two units are not a free stay', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id, groups } = await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 4, units: 2 }]
            });
            const [first, second] = groups[0]?.unitIds ?? [];
            const target = { tx, owner, accommodationId: id };
            await block({ ...target, unitId: first, days: ['2027-01-10'] });
            await block({ ...target, unitId: second, days: ['2027-01-11'] });

            expect(await searchIds({ tx, owner, params: STAY })).toEqual([]);
            // Half-open: the checkout day is free, and the day before checkIn does not count.
            expect(
                await searchIds({
                    tx,
                    owner,
                    params: { checkIn: STAY.checkIn, checkOut: new Date('2027-01-11') }
                })
            ).toEqual([id]);
            expect(
                await searchIds({
                    tx,
                    owner,
                    params: { checkIn: new Date('2027-01-11'), checkOut: STAY.checkOut }
                })
            ).toEqual([id]);
            // A lone date is ignored.
            expect(await searchIds({ tx, owner, params: { checkIn: STAY.checkIn } })).toEqual([id]);
        });
    });

    it('AC-11.4: a unit taken for one night of the stay adds no places', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id, groups } = await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 4, units: 3 }]
            });
            await block({
                tx,
                owner,
                accommodationId: id,
                unitId: groups[0]?.unitIds[0],
                days: ['2027-01-11']
            });

            expect(await searchIds({ tx, owner, params: { ...STAY, minGuests: 8 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { ...STAY, minGuests: 12 } })).toEqual([]);
            expect(await searchIds({ tx, owner, params: { minGuests: 12 } })).toEqual([id]);
        });
    });

    it.each([
        ['stored', { status: 'STORED' as const, storedAt: new Date() }],
        ['draft', { status: 'DRAFT' as const }],
        ['out of service', { outOfService: true }],
        ['deleted', { deletedAt: new Date() }]
    ])('AC-11.8: a %s unit does not make the listing appear', async (_label, unit) => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 6, unit }, { capacity: 2 }]
            });
            const { id: other } = await seedComplex({ tx, owner, groups: [{ capacity: 6 }] });

            expect(await searchIds({ tx, owner, params: { minGuests: 6 } })).toEqual([other]);
        });
    });

    it('AC-11.8: with no filters, a published complex needs one operational unit', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            await seedComplex({ tx, owner, groups: [{ capacity: 6, unit: { status: 'DRAFT' } }] });
            await seedComplex({ tx, owner, groups: [{ capacity: 6, deletedAt: new Date() }] });
            const { id } = await seedComplex({ tx, owner, groups: [{ capacity: 6 }] });

            expect(await searchIds({ tx, owner, params: {} })).toEqual([id]);
        });
    });

    it('AC-11.12: twelve units for 4 hold 48 people, not 49', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 4, units: 12 }]
            });

            expect(await searchIds({ tx, owner, params: { minGuests: 20 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { minGuests: 48 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { minGuests: 49 } })).toEqual([]);
            const [row] = await tx
                .select({ places: buildMatchedPlacesExpression({ params: {} }) })
                .from(accommodations)
                .where(eq(accommodations.id, id));
            expect(row?.places).toBe(48);
        });
    });

    it('AC-11.13: a dorm adds its beds to the private rooms', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                family: 'HOTEL',
                groups: [
                    { capacity: 6, saleMode: 'BED' },
                    { capacity: 2, units: 2 }
                ]
            });

            expect(await searchIds({ tx, owner, params: { minGuests: 10 } })).toEqual([id]);
            expect(await searchIds({ tx, owner, params: { minGuests: 11 } })).toEqual([]);
        });
    });

    it('AC-11.15: only the units with the requested rooms add places', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                groups: [
                    { capacity: 6, bedrooms: 3, bathrooms: 2 },
                    { capacity: 4, bedrooms: 1, bathrooms: 1, units: 3 }
                ]
            });
            const find = (params: Partial<AccommodationSearchInput>) =>
                searchIds({ tx, owner, params });

            expect(await find({ minBedrooms: 3, minGuests: 8 })).toEqual([]);
            expect(await find({ minBedrooms: 3, minGuests: 6 })).toEqual([id]);
            expect(await find({ minBathrooms: 2, minGuests: 8 })).toEqual([]);
            expect(await find({ minBathrooms: 2, minGuests: 6 })).toEqual([id]);
            // The upper bounds judge each group too.
            expect(await find({ maxBedrooms: 1, minGuests: 13 })).toEqual([]);
            expect(await find({ maxBathrooms: 1, minGuests: 13 })).toEqual([]);
            expect(await find({ maxGuests: 5, minGuests: 13 })).toEqual([]);
            expect(await find({ maxGuests: 5, minGuests: 12 })).toEqual([id]);
        });
    });

    it('AC-11.16: a complex in USD is not found by a price in ARS', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                groups: [{ capacity: 4, priceMinor: 10_000, currency: 'USD' }]
            });
            const range = { minPrice: 50, maxPrice: 200 };

            expect(
                await searchIds({
                    tx,
                    owner,
                    params: { ...range, currency: 'ARS' } as Partial<AccommodationSearchInput>
                })
            ).toEqual([]);
            expect(
                await searchIds({
                    tx,
                    owner,
                    params: { ...range, currency: 'USD' } as Partial<AccommodationSearchInput>
                })
            ).toEqual([id]);
        });
    });

    it('a draft complex appears for its owner, without a published unit', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { id } = await seedComplex({
                tx,
                owner,
                status: PublicationStatusEnum.DRAFT,
                groups: []
            });
            const params = { ownerId: owner.ownerId };

            expect(await searchIds({ tx, owner, params, publishedOnly: false })).toEqual([id]);
            expect(await searchIds({ tx, owner, params })).toEqual([]);
        });
    });
});

describe('search of common listings stays as it was (HOS-55)', () => {
    it('answers the same ids, in the same order, with a complex around', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const amenity = await seedAmenity(tx);
            const seedSingle = async (price: number | null, capacity: number, minute: number) => {
                const [row] = await tx
                    .insert(accommodations)
                    .values({
                        ...listingValues(owner),
                        publicationStatus: PublicationStatusEnum.PUBLISHED,
                        createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
                        price: price === null ? null : { price, currency: 'ARS' as const },
                        extraInfo: {
                            capacity,
                            minNights: 1,
                            bedrooms: capacity / 2,
                            bathrooms: 1
                        }
                    } as typeof accommodations.$inferInsert)
                    .returning({ id: accommodations.id });
                if (!row) throw new Error('Failed to insert listing');
                return row.id;
            };
            const cheap = await seedSingle(30_000, 2, 1);
            const large = await seedSingle(80_000, 6, 2);
            const unpriced = await seedSingle(null, 4, 3);
            await tx
                .insert(rAccommodationAmenity)
                .values({ accommodationId: large, amenityId: amenity });
            await tx.insert(accommodationOccupancy).values({
                accommodationId: cheap,
                date: '2027-01-11',
                source: 'MANUAL',
                createdById: owner.ownerId
            });
            const byPrice = { sortBy: 'price', sortOrder: 'asc' } as const;
            const find = async (params: Partial<AccommodationSearchInput>) =>
                searchIds({ tx, owner, params: { ...byPrice, ...params } });
            const cases: ReadonlyArray<
                readonly [Partial<AccommodationSearchInput>, readonly string[]]
            > = [
                [{}, [cheap, large, unpriced]],
                [{ minPrice: 30_000, maxPrice: 50_000 }, [cheap]],
                [{ minGuests: 4 }, [large, unpriced]],
                [{ maxGuests: 4 }, [cheap, unpriced]],
                [{ minBedrooms: 3 }, [large]],
                [{ includeNoPrice: false }, [cheap, large]],
                [{ amenities: [amenity] }, [large]],
                [{ anyAmenityGroups: [[amenity]] }, [large]],
                [{ anyAmenityGroups: [[]] }, []],
                [STAY, [large, unpriced]]
            ];

            for (const [params, expected] of cases) {
                expect(await find(params), JSON.stringify(params)).toEqual(expected);
            }

            // A complex that matches nothing changes no answer.
            await seedComplex({ tx, owner, groups: [] });
            for (const [params, expected] of cases) {
                expect(await find(params), JSON.stringify(params)).toEqual(expected);
            }
        });
    });
});
