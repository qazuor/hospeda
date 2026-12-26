/**
 * Integration test: the `enforce_unit_scope` trigger of extras 082 (HOS-4011).
 *
 * The last net against mixing the bookings of two units: a common listing cannot name a
 * unit, a complex or hotel must name one, and a calendar connection (whose `unit_id` has
 * no foreign key) must name a unit of its own listing unless it waits for revocation.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnits
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import {
    exportValues,
    occupancyValues,
    type RowOwner,
    syncValues
} from './support/accommodation-unit-rows.ts';
import {
    expectViolation,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const RAISED = 'P0001';
const EXTRAS_FILE = fileURLToPath(
    new URL('../../src/migrations/extras/082-hos55-enforce-unit-scope.trigger.sql', import.meta.url)
);

afterAll(async () => {
    await closeTestPool();
});

interface WriteInput {
    readonly db: DrizzleClient;
    readonly ids: RowOwner;
    readonly unitId: string | null;
}

/** The three guarded tables, with one INSERT and one UPDATE of the unit each. */
const TABLES = [
    {
        table: 'accommodation_occupancy',
        insert: ({ db, ids, unitId }: WriteInput) =>
            db.insert(accommodationOccupancy).values({ ...occupancyValues(ids), unitId }),
        update: ({ db, ids, unitId }: WriteInput) =>
            db
                .update(accommodationOccupancy)
                .set({ unitId })
                .where(eq(accommodationOccupancy.accommodationId, ids.accommodationId))
                .returning({ id: accommodationOccupancy.id })
    },
    {
        table: 'accommodation_calendar_sync',
        insert: ({ db, ids, unitId }: WriteInput) =>
            db.insert(accommodationCalendarSync).values({ ...syncValues(ids), unitId }),
        update: ({ db, ids, unitId }: WriteInput) =>
            db
                .update(accommodationCalendarSync)
                .set({ unitId })
                .where(eq(accommodationCalendarSync.accommodationId, ids.accommodationId))
                .returning({ id: accommodationCalendarSync.id })
    },
    {
        table: 'accommodation_calendar_export',
        insert: ({ db, ids, unitId }: WriteInput) =>
            db.insert(accommodationCalendarExport).values({ ...exportValues(ids), unitId }),
        update: ({ db, ids, unitId }: WriteInput) =>
            db
                .update(accommodationCalendarExport)
                .set({ unitId })
                .where(eq(accommodationCalendarExport.accommodationId, ids.accommodationId))
                .returning({ id: accommodationCalendarExport.id })
    }
] as const;

/** One listing of each family; the multi-unit ones with two units. */
async function seedFamilies(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    const single = await seedListing({ db, owner, family: 'SINGLE' });
    const multi = async (family: 'COMPLEX' | 'HOTEL') => {
        const accommodationId = await seedListing({ db, owner, family });
        const unitGroupId = await seedGroup({ db, accommodationId });
        return {
            ids: { accommodationId, ownerId: owner.ownerId },
            unitA: await seedUnit({ db, accommodationId, unitGroupId }),
            unitB: await seedUnit({ db, accommodationId, unitGroupId })
        };
    };
    return {
        single: { accommodationId: single, ownerId: owner.ownerId },
        complex: await multi('COMPLEX'),
        hotel: await multi('HOTEL')
    };
}

describe.each(TABLES)('enforce_unit_scope on $table (HOS-4011)', ({ table, insert, update }) => {
    it('keeps a common listing without a unit, on INSERT and UPDATE', async () => {
        await withTestTransaction(async (tx) => {
            const { single, complex } = await seedFamilies(tx);
            const message = `${table}: a SINGLE listing cannot have a unit_id`;
            expect(
                await expectViolation({
                    tx,
                    code: RAISED,
                    run: (db) => insert({ db, ids: single, unitId: complex.unitA })
                })
            ).toBe(message);

            await insert({ db: tx, ids: single, unitId: null });
            expect(await update({ db: tx, ids: single, unitId: null })).toHaveLength(1);
            expect(
                await expectViolation({
                    tx,
                    code: RAISED,
                    run: (db) => update({ db, ids: single, unitId: complex.unitA })
                })
            ).toBe(message);
        });
    });

    it.each([
        'complex',
        'hotel'
    ] as const)('AC-6.12: requires the unit of a %s, on INSERT and UPDATE', async (family) => {
        await withTestTransaction(async (tx) => {
            const { ids, unitA, unitB } = (await seedFamilies(tx))[family];
            const message = `${table}: a ${family.toUpperCase()} listing requires a unit_id`;
            expect(
                await expectViolation({
                    tx,
                    code: RAISED,
                    run: (db) => insert({ db, ids, unitId: null })
                })
            ).toBe(message);

            await insert({ db: tx, ids, unitId: unitA });
            expect(await update({ db: tx, ids, unitId: unitB })).toHaveLength(1);
            expect(
                await expectViolation({
                    tx,
                    code: RAISED,
                    run: (db) => update({ db, ids, unitId: null })
                })
            ).toBe(message);
        });
    });

    it('leaves a missing listing to the foreign key', async () => {
        await withTestTransaction(async (tx) => {
            const { ownerId } = await seedOwner({ db: tx });
            await expectViolation({
                tx,
                code: '23503',
                // PostgreSQL keeps the first 63 characters of the generated name.
                constraint: `${table}_accommodation_id_accommodations_id_fk`.slice(0, 63),
                run: (db) =>
                    insert({
                        db,
                        ids: { accommodationId: crypto.randomUUID(), ownerId },
                        unitId: null
                    })
            });
        });
    });
});

describe('enforce_unit_scope on calendar connections (HOS-4011)', () => {
    it('rejects the unit of another listing and one that does not exist', async () => {
        await withTestTransaction(async (tx) => {
            const { complex, hotel } = await seedFamilies(tx);
            for (const unitId of [hotel.unitA, crypto.randomUUID()]) {
                expect(
                    await expectViolation({
                        tx,
                        code: RAISED,
                        run: (db) =>
                            db
                                .insert(accommodationCalendarSync)
                                .values({ ...syncValues(complex.ids), unitId })
                    })
                ).toBe('accommodation_calendar_sync: the unit_id is not a unit of this listing');
            }
        });
    });

    it('accepts a soft-deleted unit: it still has to be disconnected', async () => {
        await withTestTransaction(async (tx) => {
            const { ids, unitA } = (await seedFamilies(tx)).complex;
            await tx
                .update(accommodationUnits)
                .set({ deletedAt: new Date() })
                .where(eq(accommodationUnits.id, unitA));
            const rows = await tx
                .insert(accommodationCalendarSync)
                .values({ ...syncValues(ids), unitId: unitA })
                .returning();
            expect(rows).toHaveLength(1);
        });
    });

    it('lets the purge mark a connection whose unit is gone', async () => {
        await withTestTransaction(async (tx) => {
            const { ids, unitA } = (await seedFamilies(tx)).complex;
            await tx
                .insert(accommodationCalendarSync)
                .values({ ...syncValues(ids), unitId: unitA });
            await tx.delete(accommodationUnits).where(eq(accommodationUnits.id, unitA));
            const ofListing = eq(accommodationCalendarSync.accommodationId, ids.accommodationId);

            // Any other write of that row is rejected, so the next one proves the exemption.
            await expectViolation({
                tx,
                code: RAISED,
                run: (db) =>
                    db.update(accommodationCalendarSync).set({ isActive: false }).where(ofListing)
            });
            const marked = await tx
                .update(accommodationCalendarSync)
                .set({ remoteDeletionPendingAt: new Date(), isActive: false })
                .where(ofListing)
                .returning();
            expect(marked).toHaveLength(1);
        });
    });
});

describe('extras 082 (HOS-4011)', () => {
    it('runs twice without failing or duplicating the triggers', async () => {
        await withTestTransaction(async (tx) => {
            const file = readFileSync(EXTRAS_FILE, 'utf8');
            await tx.execute(sql.raw(file));
            await tx.execute(sql.raw(file));
            const { rows } = await tx.execute<{ table: string }>(sql`
                SELECT tgrelid::regclass::text AS "table" FROM pg_trigger
                WHERE tgname = 'trg_enforce_unit_scope' ORDER BY 1`);
            expect(rows.map((row) => row.table)).toEqual([
                'accommodation_calendar_export',
                'accommodation_calendar_sync',
                'accommodation_occupancy'
            ]);
        });
    });

    it('does not run when only the listing changes family', async () => {
        await withTestTransaction(async (tx) => {
            const { single } = await seedFamilies(tx);
            await tx.insert(accommodationOccupancy).values(occupancyValues(single));
            const rows = await tx
                .update(accommodations)
                .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
                .where(eq(accommodations.id, single.accommodationId))
                .returning();
            expect(rows).toHaveLength(1);
        });
    });
});
