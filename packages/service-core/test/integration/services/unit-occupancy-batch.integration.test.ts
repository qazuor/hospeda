/**
 * Blocking and freeing several units in one request, on a real database (HOS-4083).
 * The service opens its own transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodationOccupancy,
    accommodationOccupancyModel,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    asc,
    destinations,
    eq,
    inArray,
    sql,
    users
} from '@repo/db';
import {
    OccupancySourceEnum,
    PermissionEnum,
    type UnitOccupancyBatchHttpBody
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    dropLegacyUnitUniques,
    LEGACY_UNIT_UNIQUES
} from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { batchToggleOccupancy } from '../../../src/services/accommodation/accommodation.occupancy';
import { UnitOccupancyService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const NAMES = ['Coral', 'Ceibo', 'Aromo', 'Tala', 'Sauce'];
const { AIRBNB, MANUAL } = OccupancySourceEnum;

let service: UnitOccupancyService;
let seeded: Awaited<ReturnType<typeof seedAccommodation>>[] = [];
let accommodationId: string;
let owner: Actor;
/** The five units, in the order of {@link NAMES}. */
let units: string[];

/** Seeds a complex with units, committed. */
async function seedComplex(names: readonly string[] = NAMES) {
    const db = getServiceTestDb();
    const ids = await seedAccommodation(db);
    seeded.push(ids);
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN', publicationStatus: 'DRAFT' })
        .where(eq(accommodations.id, ids.accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId: ids.accommodationId, name: 'Para 4' })
        .returning({ id: accommodationUnitGroups.id });
    const rows = await db
        .insert(accommodationUnits)
        .values(
            names.map((name) => ({
                accommodationId: ids.accommodationId,
                unitGroupId: group?.id ?? '',
                name
            }))
        )
        .returning({ id: accommodationUnits.id, name: accommodationUnits.name });
    return { ...ids, units: names.map((name) => rows.find((row) => row.name === name)?.id ?? '') };
}

type Batch = UnitOccupancyBatchHttpBody & { accommodationId: string; actor: Actor };
const batch = (change: Partial<Batch> = {}) =>
    service.applyBatch({
        actor: owner,
        accommodationId,
        unitIds: units,
        from: '2027-01-10',
        to: '2027-01-12',
        action: 'block',
        ...change
    });

/** Puts nights in a unit, as a calendar sync does. */
const sync = (unitId = '', dates: readonly string[] = []) =>
    accommodationOccupancyModel.replaceFutureSyncOccupancy({
        accommodationId,
        unitId,
        source: AIRBNB,
        fromDate: '2027-01-01',
        rows: dates.map((date) => ({
            date,
            externalEventId: `booking-${date}`,
            eventTitle: 'Reserva de Juana Pérez'
        })),
        createdById: owner.id
    });

/** Everything the listing has, as `unit date source`. */
async function calendar(): Promise<string[]> {
    const rows = await getServiceTestDb()
        .select()
        .from(accommodationOccupancy)
        .where(eq(accommodationOccupancy.accommodationId, accommodationId))
        .orderBy(asc(accommodationOccupancy.date), asc(accommodationOccupancy.source));
    return rows.map(
        ({ unitId, date, source }) => `${NAMES[units.indexOf(unitId ?? '')]} ${date} ${source}`
    );
}

/** Resolves once this many backends of the database wait for a lock. */
async function waitForWaiters(count: number): Promise<void> {
    await expect
        .poll(
            async () => {
                const { rows } = await getServiceTestDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 10_000 }
        )
        .toBe(count);
}

beforeAll(() => {
    getServiceTestDb();
    service = new UnitOccupancyService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const complex = await seedComplex();
    accommodationId = complex.accommodationId;
    units = complex.units;
    owner = createActor({
        id: complex.userId,
        permissions: [
            PermissionEnum.ACCOMMODATION_UPDATE_OWN,
            PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
        ]
    });
});

afterEach(async () => {
    const db = getServiceTestDb();
    const of = (key: keyof (typeof seeded)[number]) => seeded.map((ids) => ids[key]);
    await db.delete(accommodations).where(inArray(accommodations.id, of('accommodationId')));
    await db.delete(destinations).where(inArray(destinations.id, of('destinationId')));
    await db.delete(users).where(inArray(users.id, of('userId')));
    seeded = [];
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('with the old unique index still in place', () => {
    it('two units on one night end in 409 with nothing written, never in a 500', async () => {
        const { error } = await batch({ unitIds: units.slice(0, 2) });

        expect(error).toMatchObject({ code: 'UNIT_DATES_TAKEN', reason: 'UNIT_DATES_TAKEN' });
        expect(error?.details).toEqual({ units: [] });
        expect(await calendar()).toEqual([]);
    });

    it('a common listing keeps its route: repeating is a no-op and it frees by date', async () => {
        const common = await seedAccommodation(getServiceTestDb());
        seeded.push(common);
        const dates = ['2027-01-10', '2027-01-11'];
        const toggle = (isBlocked: boolean) =>
            batchToggleOccupancy({
                actor: { ...owner, id: common.userId },
                input: { accommodationId: common.accommodationId, dates, isBlocked }
            });

        await toggle(true);
        const repeated = await toggle(true);

        expect(repeated.map(({ date, unitId, source }) => [date, unitId, source])).toEqual([
            ['2027-01-10', null, MANUAL],
            ['2027-01-11', null, MANUAL]
        ]);
        expect(await toggle(false)).toEqual([]);
    });
});

describe('without the old unique index, as after U14.9', () => {
    let restore: string[] = [];

    beforeAll(async () => {
        const db = getServiceTestDb();
        const names = sql.join(
            LEGACY_UNIT_UNIQUES.map((name) => sql`${name}`),
            sql`, `
        );
        const { rows } = await db.execute<{ definition: string }>(
            sql`SELECT indexdef AS definition FROM pg_indexes WHERE indexname IN (${names})`
        );
        restore = rows.map(({ definition }) => definition);
        await dropLegacyUnitUniques({ db });
    });

    // The database of the worker is shared with the files that run after this one.
    afterAll(async () => {
        for (const definition of restore) {
            await getServiceTestDb().execute(sql.raw(definition));
        }
    });

    it('blocks the same nights in every unit, by hand, and answers the rows (AC-6.5)', async () => {
        const { data } = await batch({ note: 'Familia Gómez' });

        expect(data?.occupancy).toHaveLength(10);
        for (const row of data?.occupancy ?? []) {
            expect(row).toMatchObject({
                accommodationId,
                source: MANUAL,
                isBlocked: true,
                note: 'Familia Gómez',
                createdById: owner.id
            });
        }
        expect((await calendar()).sort()).toEqual(
            NAMES.flatMap((name) => [
                `${name} 2027-01-10 MANUAL`,
                `${name} 2027-01-11 MANUAL`
            ]).sort()
        );
    });

    it.each([
        ['by Airbnb', () => sync(units[3], ['2027-01-11'])],
        [
            'by hand',
            () => batch({ unitIds: units.slice(3, 4), from: '2027-01-11', note: 'Juana Pérez' })
        ]
    ])('one unit of five taken %s blocks none, and says which (AC-6.5, AC-6.6)', async (_by, take) => {
        await take();
        const before = await calendar();

        const { data, error } = await batch({ note: 'nota' });

        expect(data).toBeUndefined();
        expect(error).toMatchObject({ code: 'UNIT_DATES_TAKEN', reason: 'UNIT_DATES_TAKEN' });
        // Exactly this: no guest, no note, no source.
        expect(error?.details).toEqual({
            units: [{ unitId: units[3], name: 'Tala', dates: ['2027-01-11'] }]
        });
        expect(before).toHaveLength(1);
        expect(await calendar()).toEqual(before);
    });

    it('names a night once, even with two sources on it', async () => {
        await batch({ unitIds: units.slice(0, 1) });
        await sync(units[0], ['2027-01-10', '2027-01-11']);

        const { error } = await batch({ unitIds: units.slice(0, 1) });

        expect(error?.details).toEqual({
            units: [{ unitId: units[0], name: 'Coral', dates: ['2027-01-10', '2027-01-11'] }]
        });
    });

    it('a stay from the 10th to the 12th leaves the 12th free for another (AC-6.10)', async () => {
        const unitIds = units.slice(0, 1);
        await batch({ unitIds });
        expect(await calendar()).toEqual(['Coral 2027-01-10 MANUAL', 'Coral 2027-01-11 MANUAL']);

        const next = await batch({ unitIds, from: '2027-01-12', to: '2027-01-13' });
        const previous = await batch({ unitIds, from: '2027-01-09', to: '2027-01-10' });

        expect(next.data?.occupancy.map(({ date }) => date)).toEqual(['2027-01-12']);
        expect(previous.data?.occupancy.map(({ date }) => date)).toEqual(['2027-01-09']);
    });

    it('takes a unit in draft, stored or out of service', async () => {
        const setUnit = (id = '', values: Partial<typeof accommodationUnits.$inferInsert> = {}) =>
            getServiceTestDb()
                .update(accommodationUnits)
                .set(values)
                .where(eq(accommodationUnits.id, id));
        await setUnit(units[1], { status: 'STORED', storedAt: new Date() });
        await setUnit(units[2], { outOfService: true });

        const { data } = await batch({ unitIds: units.slice(0, 3) });

        expect(data?.occupancy).toHaveLength(6);
    });

    it('writes the largest request there can be', async () => {
        const big = await seedComplex(Array.from({ length: 100 }, (_, n) => `Cabaña ${n}`));

        const { data } = await batch({
            actor: { ...owner, id: big.userId },
            accommodationId: big.accommodationId,
            unitIds: big.units,
            from: '2027-01-01',
            to: '2027-07-20'
        });

        expect(data?.occupancy).toHaveLength(20_000);
    });

    it('a failure in the last insert leaves nothing of the first ones (AC-6.5)', async () => {
        const db = getServiceTestDb();
        const big = await seedComplex(Array.from({ length: 6 }, (_, n) => `Cabaña ${n}`));
        // 6 units by 366 nights: the last night of the last unit goes in the second insert.
        await db.execute(sql`CREATE FUNCTION u56_fail() RETURNS trigger LANGUAGE plpgsql AS
            $$ BEGIN RAISE EXCEPTION 'halfway'; END $$`);
        await db.execute(
            sql.raw(`CREATE TRIGGER u56_fail BEFORE INSERT ON accommodation_occupancy FOR EACH ROW
                WHEN (NEW.unit_id = '${big.units[5]}' AND NEW.date = '2028-01-01')
                EXECUTE FUNCTION u56_fail()`)
        );
        try {
            const { error } = await batch({
                actor: { ...owner, id: big.userId },
                accommodationId: big.accommodationId,
                unitIds: big.units,
                from: '2027-01-01',
                to: '2028-01-02'
            });

            expect(error?.code).toBe('INTERNAL_ERROR');
            const left = await db
                .select({ id: accommodationOccupancy.id })
                .from(accommodationOccupancy)
                .where(eq(accommodationOccupancy.accommodationId, big.accommodationId));
            expect(left).toHaveLength(0);
        } finally {
            await db.execute(sql`DROP FUNCTION u56_fail() CASCADE`);
        }
    });

    it('free removes only the manual nights of those units in that range (AC-6.8)', async () => {
        await batch({ unitIds: units.slice(0, 2), to: '2027-01-14' });
        await sync(units[0], ['2027-01-11']);

        const { data } = await batch({
            unitIds: units.slice(0, 1),
            from: '2027-01-11',
            to: '2027-01-13',
            action: 'free'
        });

        // The night Airbnb holds is still taken, and that is what the owner sees.
        expect(data?.occupancy.map(({ date, source }) => [date, source])).toEqual([
            ['2027-01-11', AIRBNB]
        ]);
        const rows = await calendar();
        expect(rows.filter((row) => row.startsWith('Coral'))).toEqual([
            'Coral 2027-01-10 MANUAL',
            'Coral 2027-01-11 AIRBNB',
            'Coral 2027-01-13 MANUAL'
        ]);
        expect(rows.filter((row) => row.startsWith('Ceibo'))).toHaveLength(4);
        const again = await batch({ unitIds: units.slice(0, 1), from: '2027-01-11' });
        expect(again.error?.code).toBe('UNIT_DATES_TAKEN');
    });

    it('freeing what is free changes nothing', async () => {
        expect((await batch({ action: 'free' })).data).toEqual({ occupancy: [] });
    });

    it('404 for a stranger, a unit of another listing or a deleted one, and nothing written', async () => {
        const db = getServiceTestDb();
        const other = await seedComplex(['Ajena']);
        // Same owner: a unit still belongs to one listing only.
        await db
            .update(accommodations)
            .set({ ownerId: owner.id })
            .where(eq(accommodations.id, other.accommodationId));
        const deleted = units[4] ?? '';
        await batch({ unitIds: [deleted] });
        await db
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, deleted));
        const before = await calendar();

        const live = units.slice(0, 1);
        for (const action of ['block', 'free'] as const) {
            const answers = [
                await batch({ unitIds: live, action, actor: { ...owner, id: other.userId } }),
                await batch({ unitIds: [...live, ...other.units], action }),
                await batch({ unitIds: [...live, deleted], action })
            ];
            expect(answers.map(({ error }) => error?.code)).toEqual(Array(3).fill('NOT_FOUND'));
        }
        expect(before).toHaveLength(2);
        expect(await calendar()).toEqual(before);
    });

    it('403 without the permission, before looking at the request', async () => {
        const actor = { ...owner, permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] };

        expect((await batch({ actor })).error?.code).toBe('FORBIDDEN');
        expect((await batch({ actor, unitIds: [] })).error?.code).toBe('FORBIDDEN');
    });

    it('refuses a common listing, and a check-out not after the check-in (AC-6.7)', async () => {
        const common = await seedAccommodation(getServiceTestDb());
        seeded.push(common);
        const actor = { ...owner, id: common.userId };

        const refused = await batch({ actor, accommodationId: common.accommodationId });

        expect(refused.error?.code).toBe('FAMILY_HAS_NO_UNITS');
        expect((await batch({ to: '2027-01-10' })).error?.code).toBe('VALIDATION_ERROR');
        expect(await calendar()).toEqual([]);
    });

    it('two blocks of the same units in opposite order: one wins, the other gets 409', async () => {
        let running: ReturnType<typeof batch>[] = [];
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select({ id: accommodationUnits.id })
                .from(accommodationUnits)
                .where(eq(accommodationUnits.id, [...units].sort()[2] ?? ''))
                .for('update');
            running = [batch(), batch({ unitIds: [...units].reverse() })];
            await waitForWaiters(2);
        });

        const answers = await Promise.all(running);

        const codes = answers.map(({ error }) => error?.code ?? 'OK').sort();
        expect(codes).toEqual(['OK', 'UNIT_DATES_TAKEN']);
        expect(await calendar()).toHaveLength(10);
    });

    it('a sync that got there first makes the block answer 409 with its nights', async () => {
        let blocked: ReturnType<typeof batch> | undefined;
        await getServiceTestDb().transaction(async (tx) => {
            await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                {
                    accommodationId,
                    unitId: units[1] ?? '',
                    source: AIRBNB,
                    fromDate: '2027-01-01',
                    rows: [{ date: '2027-01-10', externalEventId: 'booking' }],
                    createdById: owner.id
                },
                tx
            );
            blocked = batch();
            await waitForWaiters(1);
        });

        expect((await blocked)?.error?.details).toEqual({
            units: [{ unitId: units[1], name: 'Ceibo', dates: ['2027-01-10'] }]
        });
        expect(await calendar()).toEqual(['Ceibo 2027-01-10 AIRBNB']);
    });

    it('a sync waits for the listing without holding its unit, so they cannot deadlock', async () => {
        let syncing: ReturnType<typeof sync> | undefined;
        await getServiceTestDb().transaction(async (tx) => {
            // The block, the edits of the units and the publication all start like this.
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, accommodationId))
                .for('update');
            syncing = sync(units[0], ['2027-01-10']);
            await waitForWaiters(1);
            // NOWAIT fails if the waiting sync already holds the unit.
            await tx
                .select({ id: accommodationUnits.id })
                .from(accommodationUnits)
                .where(eq(accommodationUnits.id, units[0] ?? ''))
                .for('update', { noWait: true });
        });

        expect(await syncing).toEqual({ removed: 0, inserted: 1 });
    });

    it('syncs and blocks over the same units all settle, each block whole or not at all', async () => {
        const nights = ['2027-01-10', '2027-01-11'];

        const [blocks] = await Promise.all([
            Promise.all([batch(), batch({ unitIds: [...units].reverse() })]),
            Promise.all(units.map((unitId) => sync(unitId, nights)))
        ]);

        for (const { error } of blocks) {
            expect(['OK', 'UNIT_DATES_TAKEN']).toContain(error?.code ?? 'OK');
        }
        const rows = await calendar();
        expect(rows.filter((row) => row.endsWith('AIRBNB'))).toHaveLength(10);
        expect([0, 10]).toContain(rows.filter((row) => row.endsWith('MANUAL')).length);
    });
});
