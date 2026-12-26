/**
 * Integration test: the occupancy writes are scoped to ONE unit (HOS-4087).
 *
 * The costliest mistake of the multi-unit work: if the sync delete forgets the unit,
 * syncing "Ceibo" erases the bookings of "Coral". Also covers the lock order against the
 * unit, and that a common listing keeps working while the old unique index still exists.
 */
import { OccupancySourceEnum } from '@repo/schemas';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationOccupancyModel } from '../../src/models/accommodation/accommodationOccupancy.model.ts';
import {
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    destinations,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, getTestDb, withTestTransaction } from './helpers.ts';
import { syncValues } from './support/accommodation-unit-rows.ts';
import {
    expectViolation,
    type SeededOwner,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const { AIRBNB, MANUAL } = OccupancySourceEnum;
const model = new AccommodationOccupancyModel();

afterAll(async () => {
    await closeTestPool();
});

/** A complex with the units "Coral" and "Ceibo". */
async function seedComplex(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    const accommodationId = await seedListing({ db, owner });
    const unitGroupId = await seedGroup({ db, accommodationId });
    const coral = await seedUnit({ db, accommodationId, unitGroupId, name: 'Coral' });
    const ceibo = await seedUnit({ db, accommodationId, unitGroupId, name: 'Ceibo' });
    return { owner, ownerId: owner.ownerId, accommodationId, coral, ceibo };
}

interface SyncInput {
    readonly db: DrizzleClient;
    readonly ids: { readonly accommodationId: string; readonly ownerId: string };
    readonly unitId: string | null;
    readonly dates: readonly string[];
    readonly onlyIfCalendarId?: string;
}

/** Replaces the future Airbnb days of one unit. */
function syncAirbnb({ db, ids, unitId, dates, onlyIfCalendarId }: SyncInput) {
    return model.replaceFutureSyncOccupancy(
        {
            accommodationId: ids.accommodationId,
            unitId,
            source: AIRBNB,
            fromDate: '2027-01-01',
            rows: dates.map((date) => ({ date, externalEventId: `event-${date}` })),
            createdById: ids.ownerId,
            ...(onlyIfCalendarId === undefined ? {} : { onlyIfCalendarId })
        },
        db
    );
}

/** The days a unit holds for one source, ascending. */
async function daysOf({
    db,
    unitId,
    source = AIRBNB
}: {
    readonly db: DrizzleClient;
    readonly unitId: string;
    readonly source?: OccupancySourceEnum;
}): Promise<string[]> {
    const rows = await db
        .select({ date: accommodationOccupancy.date })
        .from(accommodationOccupancy)
        .where(
            and(
                eq(accommodationOccupancy.unitId, unitId),
                eq(accommodationOccupancy.source, source)
            )
        )
        .orderBy(asc(accommodationOccupancy.date));
    return rows.map((row) => row.date);
}

describe('occupancy writes of two units of one complex (HOS-4087)', () => {
    it('AC-7.2: syncing Ceibo deletes no date of Coral, shared days included', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const ids = await seedComplex(tx);
            await syncAirbnb({
                db: tx,
                ids,
                unitId: ids.coral,
                dates: ['2027-01-10', '2027-01-11']
            });
            await syncAirbnb({
                db: tx,
                ids,
                unitId: ids.ceibo,
                dates: ['2027-01-10', '2027-01-20']
            });

            const result = await syncAirbnb({
                db: tx,
                ids,
                unitId: ids.ceibo,
                dates: ['2027-01-11']
            });

            expect(result).toEqual({ removed: 2, inserted: 1 });
            expect(await daysOf({ db: tx, unitId: ids.coral })).toEqual([
                '2027-01-10',
                '2027-01-11'
            ]);
            expect(await daysOf({ db: tx, unitId: ids.ceibo })).toEqual(['2027-01-11']);
        });
    });

    it('emptying one unit keeps the other unit and every MANUAL row', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const ids = await seedComplex(tx);
            for (const unitId of [ids.coral, ids.ceibo]) {
                await syncAirbnb({ db: tx, ids, unitId, dates: ['2027-01-10'] });
                await model.batchUpsertManual(
                    {
                        accommodationId: ids.accommodationId,
                        unitId,
                        dates: ['2027-01-10'],
                        createdById: ids.ownerId
                    },
                    tx
                );
            }

            const result = await syncAirbnb({ db: tx, ids, unitId: ids.ceibo, dates: [] });

            expect(result).toEqual({ removed: 1, inserted: 0 });
            expect(await daysOf({ db: tx, unitId: ids.ceibo })).toEqual([]);
            expect(await daysOf({ db: tx, unitId: ids.coral })).toEqual(['2027-01-10']);
            for (const unitId of [ids.coral, ids.ceibo]) {
                expect(await daysOf({ db: tx, unitId, source: MANUAL })).toEqual(['2027-01-10']);
            }
        });
    });

    it('the manual writes touch only the unit they name', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const ids = await seedComplex(tx);
            const { accommodationId } = ids;
            const dates = ['2027-01-10', '2027-01-11', '2027-01-12'];
            for (const unitId of [ids.coral, ids.ceibo]) {
                const block = { accommodationId, unitId, dates, createdById: ids.ownerId };
                expect(await model.batchUpsertManual(block, tx)).toHaveLength(3);
                // Repeating it is a no-op, like in a common listing.
                expect(await model.batchUpsertManual(block, tx)).toHaveLength(0);
            }

            const one = await model.deleteManualByDate(
                { accommodationId, unitId: ids.ceibo, date: '2027-01-10' },
                tx
            );
            const many = await model.deleteManualByDates(
                { accommodationId, unitId: ids.ceibo, dates },
                tx
            );

            expect([one, many]).toEqual([1, 2]);
            expect(await daysOf({ db: tx, unitId: ids.ceibo, source: MANUAL })).toEqual([]);
            expect(await daysOf({ db: tx, unitId: ids.coral, source: MANUAL })).toEqual(dates);
        });
    });

    it('AC-6.10: a stay from the 10th to the 12th leaves the 12th free for another', async () => {
        await withTestTransaction(async (tx) => {
            const ids = await seedComplex(tx);
            const { accommodationId } = ids;
            const block = { accommodationId, unitId: ids.coral, createdById: ids.ownerId };
            await model.batchUpsertManual({ ...block, dates: ['2027-01-10', '2027-01-11'] }, tx);

            const stay = await model.findByAccommodationAndRange(
                { accommodationId, from: '2027-01-10', to: '2027-01-12' },
                tx
            );
            const next = await model.findByAccommodationAndRange(
                { accommodationId, from: '2027-01-12', to: '2027-01-13' },
                tx
            );

            expect(stay.map((row) => [row.date, row.unitId])).toEqual([
                ['2027-01-10', ids.coral],
                ['2027-01-11', ids.coral]
            ]);
            expect(next).toEqual([]);
            expect(
                await model.batchUpsertManual({ ...block, dates: ['2027-01-12'] }, tx)
            ).toHaveLength(1);
            // The booking that starts on the 12th does not count for the one that ends there.
            expect(
                await model.findByAccommodationAndRange(
                    { accommodationId, from: '2027-01-10', to: '2027-01-12' },
                    tx
                )
            ).toHaveLength(2);
        });
    });

    it('checks the calendar of its own connection, not the one of the other unit', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const ids = await seedComplex(tx);
            await tx.insert(accommodationCalendarSync).values([
                { ...syncValues(ids), unitId: ids.coral, externalCalendarId: 'cal-coral' },
                { ...syncValues(ids), unitId: ids.ceibo, externalCalendarId: 'cal-ceibo' }
            ]);
            const sync = (unitId: string, onlyIfCalendarId: string) =>
                syncAirbnb({ db: tx, ids, unitId, dates: ['2027-01-10'], onlyIfCalendarId });

            const aborted = { removed: 0, inserted: 0, aborted: true };
            expect(await sync(ids.coral, 'cal-ceibo')).toEqual(aborted);
            expect(await sync(ids.ceibo, 'cal-coral')).toEqual(aborted);
            expect(await sync(ids.coral, 'cal-coral')).toEqual({ removed: 0, inserted: 1 });
            expect(await sync(ids.ceibo, 'cal-ceibo')).toEqual({ removed: 0, inserted: 1 });
        });
    });

    it('writes nothing for a deleted unit, nor for a unit of another listing', async () => {
        await withTestTransaction(async (tx) => {
            const ids = await seedComplex(tx);
            const other = await seedListing({ db: tx, owner: ids.owner });
            await syncAirbnb({ db: tx, ids, unitId: ids.coral, dates: ['2027-01-10'] });
            await tx
                .update(accommodationUnits)
                .set({ deletedAt: new Date() })
                .where(eq(accommodationUnits.id, ids.coral));

            const aborted = { removed: 0, inserted: 0, aborted: true, unitDeleted: true };
            expect(
                await syncAirbnb({ db: tx, ids, unitId: ids.coral, dates: ['2027-01-11'] })
            ).toEqual(aborted);
            expect(await daysOf({ db: tx, unitId: ids.coral })).toEqual(['2027-01-10']);
            expect(
                await syncAirbnb({
                    db: tx,
                    ids: { accommodationId: other, ownerId: ids.ownerId },
                    unitId: ids.ceibo,
                    dates: ['2027-01-11']
                })
            ).toEqual(aborted);
        });
    });

    it('fails instead of losing a booking while the old index still exists', async () => {
        await withTestTransaction(async (tx) => {
            const ids = await seedComplex(tx);
            const dates = ['2027-01-10'];
            await syncAirbnb({ db: tx, ids, unitId: ids.coral, dates });
            await expectViolation({
                tx,
                code: '23505',
                constraint: 'accommodationOccupancy_accommodationId_date_source_uq',
                run: (db) => syncAirbnb({ db, ids, unitId: ids.ceibo, dates })
            });
        });
    });
});

describe('simultaneous occupancy writes, with the old unique index in place (HOS-4087)', () => {
    let owner: SeededOwner;
    const listings: string[] = [];

    beforeEach(async () => {
        owner = await seedOwner({ db: getTestDb() });
    });

    afterEach(async () => {
        const db = getTestDb();
        for (const id of listings.splice(0)) {
            await db.delete(accommodations).where(eq(accommodations.id, id));
        }
        await db.delete(users).where(eq(users.id, owner.ownerId));
        await db.delete(destinations).where(eq(destinations.id, owner.destinationId));
    });

    /** Resolves once some backend of this database waits for a lock. */
    async function waitForLockWaiter(): Promise<void> {
        await expect
            .poll(
                async () => {
                    const { rows } = await getTestDb().execute<{ waiting: number }>(
                        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return rows[0]?.waiting;
                },
                { timeout: 15_000 }
            )
            .toBeGreaterThan(0);
    }

    it('AC-6.13: two blocks of one day of a common listing settle without an error', async () => {
        const db = getTestDb();
        const accommodationId = await seedListing({ db, owner, family: 'SINGLE' });
        listings.push(accommodationId);
        const block = () => ({
            accommodationId,
            unitId: null,
            dates: ['2027-01-10'],
            createdById: owner.ownerId
        });
        let second: Promise<unknown[]> | undefined;

        await db.transaction(async (tx) => {
            expect(await model.batchUpsertManual(block(), tx)).toHaveLength(1);
            second = db.transaction((other) => model.batchUpsertManual(block(), other));
            second.catch(() => undefined);
            await waitForLockWaiter();
        });

        await expect(second).resolves.toEqual([]);
    });

    it('AC-6.13: a common listing skips a day that only the old index refuses', async () => {
        await withTestTransaction(async (tx) => {
            // Two simultaneous inserts can meet on the old index alone, in a window too short
            // to force from here. A row that differs only in its unit reaches the same state;
            // the scope trigger forbids it, so it is off inside this rolled-back transaction.
            const ids = await seedComplex(tx);
            await tx.execute(sql`ALTER TABLE accommodation_occupancy DISABLE TRIGGER USER`);
            await syncAirbnb({ db: tx, ids, unitId: ids.coral, dates: ['2027-01-10'] });

            const common = await syncAirbnb({
                db: tx,
                ids,
                unitId: null,
                dates: ['2027-01-10', '2027-01-11']
            });

            expect(common).toEqual({ removed: 0, inserted: 1 });
        });
    });

    it('a sync waits for the unit before it locks the connection', async () => {
        const db = getTestDb();
        const accommodationId = await seedListing({ db, owner });
        listings.push(accommodationId);
        const unitGroupId = await seedGroup({ db, accommodationId });
        const unitId = await seedUnit({ db, accommodationId, unitGroupId });
        const ids = { accommodationId, ownerId: owner.ownerId };
        await db
            .insert(accommodationCalendarSync)
            .values({ ...syncValues(ids), unitId, externalCalendarId: 'cal' });
        let sync: ReturnType<typeof syncAirbnb> | undefined;

        await db.transaction(async (tx) => {
            await tx
                .select({ id: accommodationUnits.id })
                .from(accommodationUnits)
                .where(eq(accommodationUnits.id, unitId))
                .for('update');
            sync = db.transaction((other) =>
                syncAirbnb({
                    db: other,
                    ids,
                    unitId,
                    dates: ['2027-01-10'],
                    onlyIfCalendarId: 'cal'
                })
            );
            sync.catch(() => undefined);
            await waitForLockWaiter();
            // NOWAIT fails if the waiting sync already holds the connection.
            const connection = await tx
                .select({ id: accommodationCalendarSync.id })
                .from(accommodationCalendarSync)
                .where(eq(accommodationCalendarSync.unitId, unitId))
                .for('update', { noWait: true });
            expect(connection).toHaveLength(1);
        });

        await expect(sync).resolves.toEqual({ removed: 0, inserted: 1 });
    });
});
