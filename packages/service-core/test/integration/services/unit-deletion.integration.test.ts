/**
 * Deleting units and groups on a real database (HOS-4475). The service opens its own transactions,
 * so the rows are committed and deleted afterwards. The races are in
 * `unit-deletion-races.integration.test.ts` and the API side is in
 * `apps/api/test/integration/listing-publication/unit-deletion.integration.test.ts`.
 */
import { accommodationOccupancyModel, accommodations, accommodationUnits, eq, sql } from '@repo/db';
import {
    OccupancySourceEnum,
    PermissionEnum,
    type UnitFutureOccupancyDetails
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { UnitDeletionService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    addCalendars,
    cleanDeletionListings,
    type DeletionComplex,
    LATER,
    NOW,
    occupy,
    seedCommon,
    seedDeletionComplex,
    snapshot,
    TODAY,
    YESTERDAY
} from './unit-deletion.fixtures';

const { AIRBNB, MANUAL } = OccupancySourceEnum;

let restoreIndexes: () => Promise<void>;
let complex: DeletionComplex;
let owner: Actor;
let now: Date;
let service: UnitDeletionService;

beforeAll(async () => {
    restoreIndexes = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
    service = new UnitDeletionService({ logger: createLoggerMock() }, { now: () => now });
});
beforeEach(async () => {
    now = NOW;
    complex = await seedDeletionComplex();
    owner = createActor({
        id: complex.userId,
        permissions: [
            PermissionEnum.ACCOMMODATION_UPDATE_OWN,
            PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
        ]
    });
});
afterEach(cleanDeletionListings);
afterAll(async () => {
    await restoreIndexes();
    await closeServiceTestPool();
});

const deleteUnit = (unitId: string, occupancyToken?: string, actor = owner) =>
    service.deleteUnit({
        actor,
        accommodationId: complex.accommodationId,
        unitId,
        occupancyToken
    });
const deleteGroup = (groupId: string, occupancyToken?: string, actor = owner) =>
    service.deleteGroup({
        actor,
        accommodationId: complex.accommodationId,
        groupId,
        occupancyToken
    });
type Answer = Awaited<ReturnType<typeof deleteUnit>>;

/** The details of the refusal that asks to confirm. */
function asked({ error }: Answer): UnitFutureOccupancyDetails {
    expect(error).toMatchObject({
        code: 'UNIT_HAS_FUTURE_OCCUPANCY',
        reason: 'UNIT_HAS_FUTURE_OCCUPANCY'
    });
    return error?.details as UnitFutureOccupancyDetails;
}
const read = () => snapshot(complex.accommodationId);
const setUnit = (unitId: string, values: Partial<typeof accommodationUnits.$inferInsert>) =>
    getServiceTestDb()
        .update(accommodationUnits)
        .set(values)
        .where(eq(accommodationUnits.id, unitId));
const setListing = (values: Partial<typeof accommodations.$inferInsert>) =>
    getServiceTestDb()
        .update(accommodations)
        .set(values)
        .where(eq(accommodations.id, complex.accommodationId));
/** Replaces the bookings of a unit, as a calendar sync does. */
const sync = (unitId: string, dates: readonly string[]) =>
    accommodationOccupancyModel.replaceFutureSyncOccupancy({
        accommodationId: complex.accommodationId,
        unitId,
        source: AIRBNB,
        fromDate: TODAY,
        rows: dates.map((date) => ({ date, externalEventId: date, eventTitle: 'Juana Pérez' })),
        createdById: owner.id
    });

describe('deleting a unit', () => {
    it('AC-5.6: asks with the dates, and the token deletes it and turns its calendar off', async () => {
        await addCalendars(complex, complex.coral);
        const before = await read();

        const details = asked(await deleteUnit(complex.coral));

        const base = { unitId: complex.coral, name: 'Coral' };
        expect(details).toEqual({
            ranges: [
                { ...base, source: AIRBNB, from: TODAY, to: '2030-05-11' },
                { ...base, source: MANUAL, from: LATER, to: '2030-06-21' }
            ],
            total: 2,
            occupancyToken: expect.stringMatching(/^[0-9a-f]{64}$/)
        });
        expect(await read()).toEqual(before);

        const { data, error } = await deleteUnit(complex.coral, details.occupancyToken);

        expect(error).toBeUndefined();
        expect(data).toEqual({ deleted: true });
        const after = await read();
        expect(after.units.find(({ id }) => id === complex.coral)).toMatchObject({
            status: 'DRAFT',
            storedAt: null,
            deletedAt: NOW,
            deletedById: owner.id
        });
        expect(after.connections).toMatchObject([
            { isActive: false, remoteDeletionPendingAt: NOW, unitId: complex.coral }
        ]);
        expect(after.exports).toMatchObject([{ revokedAt: NOW }]);
        expect(after.days.map(({ date }) => date)).toEqual([YESTERDAY]);
        // The rest of its group is as it was, photos included.
        expect(after.groups).toEqual(before.groups);
        expect(after.media).toEqual(before.media);
        expect(after.units.filter(({ id }) => id !== complex.coral)).toEqual(
            before.units.filter(({ id }) => id !== complex.coral)
        );
    });

    it('AC-5.8: a booking that came in meanwhile asks again, and deletes nothing', async () => {
        await sync(complex.coral, [LATER]);
        const first = asked(await deleteUnit(complex.coral));
        await sync(complex.coral, [LATER, '2030-06-21']);
        const before = await read();

        const second = asked(await deleteUnit(complex.coral, first.occupancyToken));

        expect(second.ranges).toMatchObject([{ from: LATER, to: '2030-06-22' }]);
        expect(second.occupancyToken).not.toBe(first.occupancyToken);
        expect(await read()).toEqual(before);
        expect((await deleteUnit(complex.coral, second.occupancyToken)).error).toBeUndefined();
    });

    it('the token of a unit does not delete another one, nor the group', async () => {
        await occupy(complex, complex.coral, [LATER]);
        const { occupancyToken } = asked(await deleteUnit(complex.coral));

        asked(await deleteGroup(complex.pair, occupancyToken));
        await occupy(complex, complex.ceibo, [LATER]);
        asked(await deleteUnit(complex.ceibo, occupancyToken));
    });

    it('without future nights it asks nothing, and the past stays', async () => {
        await occupy(complex, complex.coral, [YESTERDAY]);

        expect((await deleteUnit(complex.coral)).error).toBeUndefined();
        expect((await read()).days.map(({ date }) => date)).toEqual([YESTERDAY]);
    });

    it('today counts until midnight in Argentina, whatever the day is in UTC', async () => {
        await occupy(complex, complex.coral, [TODAY]);

        expect(asked(await deleteUnit(complex.coral)).total).toBe(1);
        now = new Date('2030-05-11T03:00:00.000Z');
        expect((await deleteUnit(complex.coral)).error).toBeUndefined();
        expect((await read()).days).toHaveLength(1);
    });

    it('AC-5.9: the last one takes its group, and every photo waits for the remote deletion', async () => {
        const before = await read();
        expect((await deleteUnit(complex.aromo)).error).toBeUndefined();

        const { groups, media, listing } = await read();
        expect(groups.map(({ deletedAt }) => deletedAt)).toEqual([null, NOW]);
        const [cover, pair, ...ofTheGroup] = media;
        expect([cover, pair]).toEqual(before.media.slice(0, 2));
        const marked = { deletedAt: NOW, remoteDeletionPendingAt: NOW };
        expect(ofTheGroup).toMatchObject([
            { ...marked, publicId: 'hospeda/test/old' },
            { ...marked, publicId: 'hospeda/test/archived', state: 'archived' }
        ]);
        // Recomputed: the biggest group is gone.
        expect(listing.extraInfo).toMatchObject({ capacity: 4 });
    });

    it('keepGroup refuses the last one of its group, with its dates seen or not', async () => {
        const keepGroup = (unitId: string, occupancyToken?: string) =>
            service.deleteUnit({
                actor: owner,
                accommodationId: complex.accommodationId,
                unitId,
                occupancyToken,
                keepGroup: true
            });
        const refusal = { code: 'ALREADY_EXISTS', reason: 'LAST_UNIT_OF_GROUP' };
        await occupy(complex, complex.aromo, [LATER]);
        const { occupancyToken } = asked(await deleteUnit(complex.aromo));
        const before = await read();

        expect((await keepGroup(complex.aromo)).error).toMatchObject(refusal);
        expect((await keepGroup(complex.aromo, occupancyToken)).error).toMatchObject(refusal);
        expect(await read()).toEqual(before);

        // The other group keeps one: only the second deletion would take it.
        expect((await keepGroup(complex.coral)).data).toEqual({ deleted: true });
        expect((await keepGroup(complex.ceibo)).error).toMatchObject(refusal);
        expect((await deleteUnit(complex.aromo, occupancyToken)).data).toEqual({ deleted: true });
    });

    it('a stored unit is deleted too, and stops being stored', async () => {
        await setUnit(complex.coral, { status: 'STORED', storedAt: NOW });

        expect((await deleteUnit(complex.coral)).error).toBeUndefined();
        expect((await read()).units[0]).toMatchObject({ status: 'DRAFT', storedAt: null });
    });

    it('frees a place without showing a stored unit by itself', async () => {
        await setUnit(complex.ceibo, { status: 'STORED', storedAt: NOW });

        expect((await deleteUnit(complex.coral)).error).toBeUndefined();
        expect((await read()).units[1]).toMatchObject({ status: 'STORED', storedAt: NOW });
    });
});

describe('the last unit in service (AC-5.2)', () => {
    beforeEach(async () => {
        await setUnit(complex.ceibo, { status: 'DRAFT' });
        await setUnit(complex.aromo, { outOfService: true });
    });

    it('is refused in a published listing, before looking at its nights', async () => {
        await occupy(complex, complex.coral, [LATER]);
        const before = await read();

        for (const answer of [await deleteUnit(complex.coral), await deleteGroup(complex.pair)]) {
            expect(answer.error).toMatchObject({
                code: 'LAST_OPERATIVE_UNIT',
                reason: 'LAST_OPERATIVE_UNIT'
            });
            expect(answer.error?.details).toBeUndefined();
        }
        expect(await read()).toEqual(before);
    });

    it('does not stop deleting one that is not in service', async () => {
        expect((await deleteUnit(complex.ceibo)).error).toBeUndefined();
        expect((await deleteUnit(complex.aromo)).error).toBeUndefined();
    });

    it('nor does it when nothing is in service any more', async () => {
        await setUnit(complex.coral, { outOfService: true });

        expect((await deleteUnit(complex.coral)).error).toBeUndefined();
    });

    it.each([
        'DRAFT',
        'UNPUBLISHED_BY_BILLING',
        'MODERATED'
    ] as const)('may go when the listing is %s, down to no units at all', async (publicationStatus) => {
        await setListing({ publicationStatus });

        expect((await deleteGroup(complex.pair)).data).toEqual({ deleted: true });
        expect((await deleteUnit(complex.aromo)).error).toBeUndefined();
        const { units, groups } = await read();
        expect([...units, ...groups].every(({ deletedAt }) => deletedAt)).toBe(true);
    });
});

describe('deleting a group', () => {
    it('AC-5.11: one token covers all its units, and a new booking in any of them asks again', async () => {
        await addCalendars(complex, complex.coral);
        await addCalendars(complex, complex.ceibo);
        await addCalendars(complex, complex.aromo);
        const first = asked(await deleteGroup(complex.pair));
        expect(first.total).toBe(4);
        expect(new Set(first.ranges.map(({ name }) => name))).toEqual(new Set(['Coral', 'Ceibo']));
        await occupy(complex, complex.ceibo, ['2030-07-01']);
        const before = await read();

        const second = asked(await deleteGroup(complex.pair, first.occupancyToken));

        expect(second.total).toBe(5);
        expect(await read()).toEqual(before);
        expect((await deleteGroup(complex.pair, second.occupancyToken)).error).toBeUndefined();

        const after = await read();
        expect(after.units.map(({ deletedAt }) => deletedAt)).toEqual([NOW, NOW, null]);
        expect(after.groups.map(({ deletedAt }) => deletedAt)).toEqual([NOW, null]);
        const isOfAromo = ({ unitId }: { unitId: string | null }) => unitId === complex.aromo;
        for (const kind of ['connections', 'exports'] as const) {
            expect(after[kind].filter(isOfAromo)).toEqual(before[kind].filter(isOfAromo));
        }
        expect(after.days.filter(isOfAromo)).toEqual(before.days.filter(isOfAromo));
        const rest = after.days.filter((day) => !isOfAromo(day));
        expect(rest.map(({ date }) => date)).toEqual([YESTERDAY, YESTERDAY]);
        expect(after.connections.filter(({ isActive }) => isActive)).toHaveLength(1);
        expect(after.exports.filter(({ revokedAt }) => !revokedAt)).toHaveLength(1);
    });
});

describe('what does not exist', () => {
    it('answers the same for a foreign, a missing and a deleted one', async () => {
        const other = await seedDeletionComplex(complex.userId);
        expect((await deleteUnit(complex.aromo)).error).toBeUndefined();
        const missing = crypto.randomUUID();

        const units = await Promise.all(
            [other.coral, missing, complex.aromo].map((id) => deleteUnit(id))
        );
        const groups = await Promise.all(
            [other.pair, missing, complex.single].map((id) => deleteGroup(id))
        );

        for (const [first, ...rest] of [units, groups]) {
            expect(first?.error?.code).toBe('NOT_FOUND');
            for (const { error } of rest) {
                expect(error).toMatchObject({
                    code: first?.error?.code,
                    message: first?.error?.message
                });
            }
        }
        expect((await snapshot(other.accommodationId)).units.every((unit) => !unit.deletedAt)).toBe(
            true
        );
    });

    it('a listing of somebody else does not exist, and a common one has no units', async () => {
        const stranger = createActor({
            id: crypto.randomUUID(),
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        });
        expect((await deleteUnit(complex.coral, undefined, stranger)).error?.code).toBe(
            'NOT_FOUND'
        );

        const accommodationId = await seedCommon(complex.userId);
        const { error } = await service.deleteUnit({
            actor: owner,
            accommodationId,
            unitId: complex.coral
        });
        expect(error?.code).toBe('FAMILY_HAS_NO_UNITS');
    });
});

it('leaves a common listing and another complex of the owner as they were', async () => {
    const common = { accommodationId: await seedCommon(complex.userId), userId: complex.userId };
    const other = await seedDeletionComplex(complex.userId);
    await addCalendars(common, null);
    await addCalendars(other, other.coral);
    await addCalendars(complex, complex.coral);
    const readOthers = () =>
        Promise.all([common, other].map((one) => snapshot(one.accommodationId)));
    const before = await readOthers();

    const { occupancyToken } = asked(await deleteGroup(complex.pair));
    expect((await deleteGroup(complex.pair, occupancyToken)).error).toBeUndefined();

    expect(await readOthers()).toEqual(before);
});

describe('all or nothing', () => {
    it.each([
        ['accommodation_occupancy', 'DELETE'],
        ['accommodation_calendar_export', 'UPDATE'],
        ['accommodation_calendar_sync', 'UPDATE'],
        ['accommodation_unit', 'UPDATE'],
        ['accommodation_unit_group', 'UPDATE'],
        ['accommodation_media', 'UPDATE'],
        ['accommodations', 'UPDATE']
    ])('a failure on %s leaves everything as it was', async (table, operation) => {
        await addCalendars(complex, complex.aromo);
        const { occupancyToken } = asked(await deleteUnit(complex.aromo));
        const before = await read();
        const db = getServiceTestDb();
        await db.execute(sql`CREATE OR REPLACE FUNCTION it_injected_failure() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`);
        const target = sql.identifier(table);
        try {
            await db.execute(sql`CREATE TRIGGER it_injected_failure BEFORE ${sql.raw(operation)}
                ON ${target} FOR EACH ROW EXECUTE FUNCTION it_injected_failure()`);
            // The statement that failed is the one of this table, and no other.
            const statement = new RegExp(`(update|delete from)\\s+"?${table}"?\\s`, 'i');
            await expect(deleteUnit(complex.aromo, occupancyToken)).rejects.toThrow(statement);
        } finally {
            await db.execute(sql`DROP TRIGGER IF EXISTS it_injected_failure ON ${target}`);
        }

        expect(await read()).toEqual(before);
        // The same request works once nothing fails: every step above was really reached.
        expect((await deleteUnit(complex.aromo, occupancyToken)).error).toBeUndefined();
    });
});
