/**
 * Deleting a unit while a calendar sync, a block by hand or another deletion runs, on real
 * connections (HOS-4475). Whoever enters first decides, and no booking is ever lost unseen.
 */
import { accommodationOccupancyModel, accommodations, accommodationUnits, eq, sql } from '@repo/db';
import {
    OccupancySourceEnum,
    PermissionEnum,
    type UnitFutureOccupancyDetails
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import {
    UnitDeletionService,
    UnitOccupancyService
} from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    cleanDeletionListings,
    type DeletionComplex,
    LATER,
    NOW,
    seedDeletionComplex,
    snapshot,
    TODAY,
    waitForWaiters
} from './unit-deletion.fixtures';

const { AIRBNB, MANUAL } = OccupancySourceEnum;

let restoreIndexes: () => Promise<void>;
let complex: DeletionComplex;
let owner: Actor;
let service: UnitDeletionService;

beforeAll(async () => {
    restoreIndexes = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
    service = new UnitDeletionService({ logger: createLoggerMock() }, { now: () => NOW });
});
beforeEach(async () => {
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

describe('at the same time as another change, on real connections', () => {
    /** Queues the requests on the listing, in this order, and lets them go. */
    async function inOrder<A, B>(
        first: () => Promise<A>,
        second: () => Promise<B>
    ): Promise<[A, B]> {
        const db = getServiceTestDb();
        let running: [Promise<A>, Promise<B>] | undefined;
        await db.transaction(async (tx) => {
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, complex.accommodationId))
                .for('update');
            const one = first();
            await waitForWaiters(1);
            running = [one, second()];
            await waitForWaiters(2);
        });
        if (!running) throw new Error('Nothing ran');
        return Promise.all(running);
    }
    const NEW_NIGHT = '2030-06-25';
    const block = () =>
        new UnitOccupancyService({ logger: createLoggerMock() }).applyBatch({
            actor: owner,
            accommodationId: complex.accommodationId,
            unitIds: [complex.coral],
            from: NEW_NIGHT,
            to: '2030-06-26',
            action: 'block'
        });

    it('a sync that enters first makes the deletion ask again', async () => {
        await sync(complex.coral, [LATER]);
        const { occupancyToken } = asked(await deleteUnit(complex.coral));

        const [, answer] = await inOrder(
            () => sync(complex.coral, [LATER, NEW_NIGHT]),
            () => deleteUnit(complex.coral, occupancyToken)
        );

        expect(asked(answer).ranges.map(({ from }) => from)).toEqual([LATER, NEW_NIGHT]);
        expect((await read()).days).toHaveLength(2);
    });

    it('a sync that enters second writes nothing in the deleted unit', async () => {
        await sync(complex.coral, [LATER]);
        const { occupancyToken } = asked(await deleteUnit(complex.coral));

        const [answer] = await inOrder(
            () => deleteUnit(complex.coral, occupancyToken),
            () => sync(complex.coral, [LATER, NEW_NIGHT])
        );

        expect(answer.error).toBeUndefined();
        expect((await read()).days).toEqual([]);
    });

    it('a block by hand that enters first makes the deletion ask', async () => {
        const [blocked, answer] = await inOrder(block, () => deleteUnit(complex.coral));

        expect(blocked.error).toBeUndefined();
        expect(asked(answer).ranges).toMatchObject([{ from: NEW_NIGHT, source: MANUAL }]);
        expect((await read()).days).toHaveLength(1);
    });

    it('a block by hand that enters second finds no unit', async () => {
        const [answer, blocked] = await inOrder(() => deleteUnit(complex.coral), block);

        expect(answer.error).toBeUndefined();
        expect(blocked.error?.code).toBe('NOT_FOUND');
        expect((await read()).days).toEqual([]);
    });

    it('nobody writes a night between the check and the deletion', async () => {
        await sync(complex.coral, [LATER]);
        const { occupancyToken } = asked(await deleteUnit(complex.coral));
        const db = getServiceTestDb();
        let running: [ReturnType<typeof deleteUnit>, ReturnType<typeof sync>] | undefined;

        // It already compared the token: holding the night stops it right at the deletion.
        await db.transaction(async (tx) => {
            await tx.execute(sql`SELECT 1 FROM accommodation_occupancy
                WHERE unit_id = ${complex.coral} FOR UPDATE`);
            const deletion = deleteUnit(complex.coral, occupancyToken);
            await waitForWaiters(1);
            running = [deletion, sync(complex.coral, [LATER, NEW_NIGHT])];
            await waitForWaiters(2);
        });

        expect((await running?.[0])?.error).toBeUndefined();
        await running?.[1];
        expect((await read()).days).toEqual([]);
    });

    it('two deletions never leave the published listing without a unit in service', async () => {
        await setUnit(complex.aromo, { outOfService: true });

        const answers = await inOrder(
            () => deleteUnit(complex.coral),
            () => deleteUnit(complex.ceibo)
        );

        expect(answers.map(({ error }) => error?.code)).toEqual([undefined, 'LAST_OPERATIVE_UNIT']);
    });

    it('two deletions of the last two units of a group delete the group too', async () => {
        const answers = await inOrder(
            () => deleteUnit(complex.coral),
            () => deleteUnit(complex.ceibo)
        );

        expect(answers.map(({ error }) => error)).toEqual([undefined, undefined]);
        expect((await read()).groups[0]?.deletedAt).toEqual(NOW);
    });
});
