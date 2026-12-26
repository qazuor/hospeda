/**
 * Integration test: unit groups, units and the family of a listing (HOS-4012).
 *
 * Every rule here lives in the DATABASE: the CHECKs built from the `@repo/schemas`
 * constants, the composite FK that keeps a unit inside its listing, and the
 * expression index that settles two simultaneous requests for one unit name (AC-2.4).
 */
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    destinations,
    rAccommodationUnitGroupAmenity,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, getTestPool, withTestTransaction } from './helpers.ts';
import {
    expectViolation,
    listingValues,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const CHECK = '23514';
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const NAME_INDEX = 'accommodationUnit_accommodationId_name_uq';

afterAll(async () => {
    await closeTestPool();
});

type ListingInsert = typeof accommodations.$inferInsert;
type GroupInsert = typeof accommodationUnitGroups.$inferInsert;
type UnitInsert = typeof accommodationUnits.$inferInsert;

/** Bypasses the column types: these tests send values TypeScript already rejects. */
function invalid<T>(value: Record<string, unknown>): Partial<T> {
    return value as Partial<T>;
}

describe('accommodations.family (HOS-4012)', () => {
    it('leaves a listing inserted with the old columns as SINGLE, with nothing else', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            // Literal SQL: exactly what the previous version of the code names.
            const { rows } = await tx.execute<{ id: string }>(sql`
                INSERT INTO accommodations
                    (slug, name, summary, type, description, owner_id, destination_id,
                     publication_status, inactive_since, deadlines_version)
                VALUES (${`old-${crypto.randomUUID()}`}, 'Old', 'Old', 'HOTEL', 'Old',
                    ${owner.ownerId}, ${owner.destinationId}, 'DRAFT', now(), 1)
                RETURNING id`);
            const id = rows[0]?.id as string;

            const [row] = await tx.select().from(accommodations).where(eq(accommodations.id, id));
            expect(row).toMatchObject({ family: 'SINGLE', unitNoun: null, plannedUnitCount: null });
            expect(
                await tx.$count(
                    accommodationUnitGroups,
                    eq(accommodationUnitGroups.accommodationId, id)
                )
            ).toBe(0);
            expect(
                await tx.$count(accommodationUnits, eq(accommodationUnits.accommodationId, id))
            ).toBe(0);
        });
    });

    it.each<[string, Partial<ListingInsert>]>([
        ['SINGLE without a noun', { family: 'SINGLE', unitNoun: null }],
        ['COMPLEX with a noun', { family: 'COMPLEX', unitNoun: 'BUNGALOW' }],
        ['HOTEL with a noun', { family: 'HOTEL', unitNoun: 'ROOM' }],
        ['1 planned unit', { plannedUnitCount: 1 }],
        ['300 planned units', { plannedUnitCount: 300 }]
    ])('accepts %s', async (_label, values) => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const rows = await tx
                .insert(accommodations)
                .values({ ...listingValues(owner), ...values })
                .returning();
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject(values);
        });
    });

    it.each<[string, Partial<ListingInsert>, string]>([
        [
            'an unknown family',
            invalid<ListingInsert>({ family: 'RESORT', unitNoun: 'ROOM' }),
            'accommodations_family_valid'
        ],
        [
            'an unknown noun',
            invalid<ListingInsert>({ family: 'HOTEL', unitNoun: 'TENT' }),
            'accommodations_unit_noun_valid'
        ],
        [
            'SINGLE with a noun',
            { family: 'SINGLE', unitNoun: 'CABIN' },
            'accommodations_unit_noun_iff_multi'
        ],
        [
            'COMPLEX without a noun',
            { family: 'COMPLEX', unitNoun: null },
            'accommodations_unit_noun_iff_multi'
        ],
        [
            'HOTEL without a noun',
            { family: 'HOTEL', unitNoun: null },
            'accommodations_unit_noun_iff_multi'
        ],
        ['0 planned units', { plannedUnitCount: 0 }, 'accommodations_planned_unit_count_valid'],
        ['301 planned units', { plannedUnitCount: 301 }, 'accommodations_planned_unit_count_valid']
    ])('rejects %s', async (_label, values, constraint) => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            await expectViolation({
                tx,
                code: CHECK,
                constraint,
                run: (sp) =>
                    sp.insert(accommodations).values({ ...listingValues(owner), ...values })
            });
        });
    });
});

describe('accommodation_unit_group (HOS-4012)', () => {
    it.each<[string, Partial<GroupInsert>]>([
        ['an incomplete group', {}],
        ['the lower bounds', { capacity: 1, bedrooms: 0, bathrooms: 0, areaM2: 1, priceMinor: 1 }],
        ['the upper bounds', { capacity: 100, bedrooms: 50, bathrooms: 50 }],
        ['a dorm in dollars', { saleMode: 'BED', currency: 'USD' }],
        ['a shared bathroom with 0 bathrooms', { bathroomKind: 'SHARED', bathrooms: 0 }],
        ['a private bathroom still undeclared', { bathroomKind: 'PRIVATE', bathrooms: null }]
    ])('accepts %s', async (_label, values) => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const accommodationId = await seedListing({ db: tx, owner });
            const id = await seedGroup({ db: tx, accommodationId, ...values });
            const [row] = await tx
                .select()
                .from(accommodationUnitGroups)
                .where(eq(accommodationUnitGroups.id, id));
            expect(row).toMatchObject({ version: 1, beds: [], sortOrder: 0, ...values });
        });
    });

    it.each<[string, Partial<GroupInsert>, string]>([
        ['an unknown sale mode', invalid<GroupInsert>({ saleMode: 'ROOM' }), 'sale_mode_valid'],
        ['an unknown currency', invalid<GroupInsert>({ currency: 'XXX' }), 'currency_valid'],
        ['price 0', { priceMinor: 0 }, 'price_valid'],
        ['capacity 0', { capacity: 0 }, 'capacity_valid'],
        ['capacity 101', { capacity: 101 }, 'capacity_valid'],
        ['-1 bedrooms', { bedrooms: -1 }, 'bedrooms_valid'],
        ['51 bedrooms', { bedrooms: 51 }, 'bedrooms_valid'],
        ['-1 bathrooms', { bathrooms: -1 }, 'bathrooms_valid'],
        ['51 bathrooms', { bathrooms: 51 }, 'bathrooms_valid'],
        ['0 m2', { areaM2: 0 }, 'area_valid'],
        [
            'an unknown bathroom kind',
            invalid<GroupInsert>({ bathroomKind: 'NONE' }),
            'bathroom_kind_valid'
        ],
        [
            'a shared bathroom with 1 bathroom',
            { bathroomKind: 'SHARED', bathrooms: 1 },
            'shared_bathroom_zero'
        ],
        [
            'a shared bathroom with NULL bathrooms',
            { bathroomKind: 'SHARED', bathrooms: null },
            'shared_bathroom_zero'
        ]
    ])('rejects %s', async (_label, values, suffix) => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const accommodationId = await seedListing({ db: tx, owner });
            await expectViolation({
                tx,
                code: CHECK,
                constraint: `accommodation_unit_group_${suffix}`,
                run: (sp) => seedGroup({ db: sp, accommodationId, ...values })
            });
        });
    });

    it('goes with the listing, and takes its units and amenities along', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const accommodationId = await seedListing({ db: tx, owner });
            const unitGroupId = await seedGroup({ db: tx, accommodationId });
            await seedUnit({ db: tx, accommodationId, unitGroupId });
            const [amenity] = await tx
                .insert(amenities)
                .values({ slug: `hos55-${crypto.randomUUID()}`, type: 'KITCHEN' })
                .returning({ id: amenities.id });
            const amenityId = amenity?.id as string;
            await tx.insert(rAccommodationUnitGroupAmenity).values({ unitGroupId, amenityId });
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'r_accommodation_unit_group_amenity_unit_group_id_amenity_id_pk',
                run: (sp) =>
                    sp.insert(rAccommodationUnitGroupAmenity).values({ unitGroupId, amenityId })
            });

            await tx.delete(accommodations).where(eq(accommodations.id, accommodationId));

            expect(
                await tx.$count(accommodationUnits, eq(accommodationUnits.unitGroupId, unitGroupId))
            ).toBe(0);
            expect(
                await tx.$count(
                    rAccommodationUnitGroupAmenity,
                    eq(rAccommodationUnitGroupAmenity.unitGroupId, unitGroupId)
                )
            ).toBe(0);
        });
    });
});

describe('accommodation_unit (HOS-4012)', () => {
    /** A complex with one group. */
    async function complex(tx: DrizzleClient) {
        const owner = await seedOwner({ db: tx });
        const accommodationId = await seedListing({ db: tx, owner });
        const unitGroupId = await seedGroup({ db: tx, accommodationId });
        return { owner, accommodationId, unitGroupId };
    }

    it('rejects a unit that points at the group of another listing', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, unitGroupId } = await complex(tx);
            const other = await seedListing({ db: tx, owner });
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationUnit_unitGroupId_accommodationId_fk',
                run: (sp) => seedUnit({ db: sp, accommodationId: other, unitGroupId })
            });
        });
    });

    it.each<[string, Partial<UnitInsert>]>([
        ['DRAFT', { status: 'DRAFT' }],
        ['PUBLISHED', { status: 'PUBLISHED' }],
        ['STORED with its date', { status: 'STORED', storedAt: new Date() }]
    ])('accepts %s', async (_label, values) => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, unitGroupId } = await complex(tx);
            const id = await seedUnit({ db: tx, accommodationId, unitGroupId, ...values });
            expect(id).toBeTruthy();
        });
    });

    it.each<[string, Partial<UnitInsert>, string]>([
        ['STORED without a date', { status: 'STORED' }, 'stored_at_iff_stored'],
        ['DRAFT with a date', { status: 'DRAFT', storedAt: new Date() }, 'stored_at_iff_stored'],
        ['an unknown status', invalid<UnitInsert>({ status: 'HIDDEN' }), 'status_valid']
    ])('rejects %s', async (_label, values, suffix) => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, unitGroupId } = await complex(tx);
            await expectViolation({
                tx,
                code: CHECK,
                constraint: `accommodation_unit_${suffix}`,
                run: (sp) => seedUnit({ db: sp, accommodationId, unitGroupId, ...values })
            });
        });
    });

    it('compares names ignoring case and outer spaces, per listing, among live units', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodationId, unitGroupId } = await complex(tx);
            const first = await seedUnit({
                db: tx,
                accommodationId,
                unitGroupId,
                name: 'Cabaña 1'
            });
            const repeated = { accommodationId, unitGroupId, name: ' cabaña 1 ' };
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: NAME_INDEX,
                run: (sp) => seedUnit({ db: sp, ...repeated })
            });

            const other = await seedListing({ db: tx, owner });
            const otherGroup = await seedGroup({ db: tx, accommodationId: other });
            await seedUnit({
                db: tx,
                accommodationId: other,
                unitGroupId: otherGroup,
                name: 'Cabaña 1'
            });

            await tx
                .update(accommodationUnits)
                .set({ deletedAt: new Date() })
                .where(eq(accommodationUnits.id, first));
            expect(await seedUnit({ db: tx, ...repeated })).toBeTruthy();
        });
    });

    it('AC-2.4: of two simultaneous renames to one name, one is saved and one fails', async () => {
        // Committed fixtures: the race needs two real connections.
        const db = getTestDb();
        const { owner, accommodationId, unitGroupId } = await complex(db);
        const a = await seedUnit({ db, accommodationId, unitGroupId, name: 'A' });
        const b = await seedUnit({ db, accommodationId, unitGroupId, name: 'B' });
        const [one, two] = await Promise.all([getTestPool().connect(), getTestPool().connect()]);
        const rename = 'UPDATE accommodation_unit SET name = $1 WHERE id = $2';
        try {
            await one.query('BEGIN');
            await two.query('BEGIN');
            await one.query(rename, ['Cabaña 1', a]);
            // Blocks on the uncommitted index entry of the first transaction.
            const second = two.query(rename, ['cabaña 1', b]).then(
                () => null,
                (error: unknown) => error
            );
            await one.query('COMMIT');
            expect(await second).toMatchObject({ code: UNIQUE, constraint: NAME_INDEX });
            await two.query('ROLLBACK');

            const rows = await db
                .select({ id: accommodationUnits.id, name: accommodationUnits.name })
                .from(accommodationUnits)
                .where(inArray(accommodationUnits.id, [a, b]));
            expect(Object.fromEntries(rows.map(({ id, name }) => [id, name]))).toEqual({
                [a]: 'Cabaña 1',
                [b]: 'B'
            });
        } finally {
            one.release();
            two.release();
            await db.delete(accommodations).where(eq(accommodations.id, accommodationId));
            await db.delete(users).where(eq(users.id, owner.ownerId));
            await db.delete(destinations).where(eq(destinations.id, owner.destinationId));
        }
    });

    it('refreshes updated_at through the extras trigger', async () => {
        await withTestTransaction(async (tx) => {
            const { rows } = await tx.execute<{ event_object_table: string }>(sql`
                SELECT event_object_table FROM information_schema.triggers
                WHERE trigger_name LIKE 'trg_set_updated_at_accommodation_unit%'
                ORDER BY 1`);
            expect(rows.map((row) => row.event_object_table)).toEqual([
                'accommodation_unit',
                'accommodation_unit_group'
            ]);
        });
    });
});
