/**
 * The change of family of a draft against whoever writes on it at the same moment (HOS-4474), on
 * separate real connections: a blocked day, a calendar sync and a request of conversion.
 */
import {
    accommodationCalendarSync,
    accommodationConversions,
    accommodationOccupancy,
    accommodationOccupancyModel,
    accommodations,
    and,
    eq,
    sql
} from '@repo/db';
import { OccupancySourceEnum, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationConversionService } from '../../../src/services/accommodation-conversion';
import { AccommodationFamilyService } from '../../../src/services/accommodation-unit';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    cleanFamilyListing,
    connection,
    DAY,
    ids,
    seedFamilyListing,
    snapshot,
    TO
} from './accommodation-family.fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => true
}));

beforeEach(seedFamilyListing);
afterEach(cleanFamilyListing);
afterAll(async () => {
    await closeServiceTestPool();
});

describe('a calendar write that waits for the change', () => {
    it('a blocked day that waits for the change never stays without a unit', async () => {
        const db = getServiceTestDb();
        let block: Promise<unknown> = Promise.resolve();
        await db.transaction(async (tx) => {
            const isListing = eq(accommodations.id, ids.accommodationId);
            await tx.select().from(accommodations).where(isListing).for('update');
            await tx
                .update(accommodations)
                .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
                .where(isListing);
            block = accommodationOccupancyModel
                .batchUpsertManual({
                    accommodationId: ids.accommodationId,
                    unitId: null,
                    dates: [DAY],
                    createdById: ids.userId
                } as never)
                .then(
                    () => 'written',
                    () => 'refused'
                );
            await new Promise((resolve) => setTimeout(resolve, 300));
        });

        expect(await block).toBe('refused');
        expect(
            await db
                .select()
                .from(accommodationOccupancy)
                .where(
                    and(
                        eq(accommodationOccupancy.accommodationId, ids.accommodationId),
                        eq(accommodationOccupancy.date, DAY)
                    )
                )
        ).toEqual([]);
    });

    it('a sync that waits for the change does not hold the connection it moves', async () => {
        const db = getServiceTestDb();
        await db.insert(accommodationCalendarSync).values(connection({ externalCalendarId: 'x' }));
        let sync: Promise<unknown> = Promise.resolve();
        await db.transaction(async (tx) => {
            const isListing = eq(accommodations.id, ids.accommodationId);
            await tx.select().from(accommodations).where(isListing).for('update');
            sync = accommodationOccupancyModel.replaceFutureSyncOccupancy({
                accommodationId: ids.accommodationId,
                unitId: null,
                source: OccupancySourceEnum.AIRBNB,
                fromDate: '2030-01-01',
                rows: [{ date: DAY, externalEventId: 'e' }],
                createdById: ids.userId,
                onlyIfCalendarId: 'x'
            });
            await new Promise((resolve) => setTimeout(resolve, 300));
            // Holding it would be a deadlock: the change writes it with the listing taken.
            await tx
                .select()
                .from(accommodationCalendarSync)
                .where(eq(accommodationCalendarSync.accommodationId, ids.accommodationId))
                .for('update', { noWait: true });
        });

        await sync;
        expect((await snapshot()).days).toHaveLength(1);
    });
});

describe('a request of conversion against the change', () => {
    const owner = () =>
        createActor({ id: ids.userId, permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
    const change = async () => {
        const { error } = await new AccommodationFamilyService({
            logger: createLoggerMock()
        }).change({ actor: owner(), accommodationId: ids.accommodationId, data: TO.COMPLEX });
        return error?.code ?? 'done';
    };
    const request = () =>
        new AccommodationConversionService({ flags: { evaluateFlag: async () => true } })
            .requestConversion({
                actor: owner(),
                input: {
                    kind: 'CONVERT',
                    targetId: ids.accommodationId,
                    targetFamily: 'COMPLEX',
                    sourceIds: []
                }
            })
            .then(
                () => 'done',
                (error: { code?: string }) => error.code ?? String(error)
            );

    /** Runs both with the listing taken, so the second one starts while the first one waits. */
    async function inOrder(first: () => Promise<string>, second: () => Promise<string>) {
        const db = getServiceTestDb();
        const waiting = (count: number) =>
            expect
                .poll(
                    async () => {
                        const { rows } = await db.execute(
                            sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                                WHERE datname = current_database() AND wait_event_type = 'Lock'`
                        );
                        return (rows[0] as { n: number }).n;
                    },
                    { timeout: 10_000 }
                )
                .toBe(count);
        let running: readonly Promise<string>[] = [];
        await db.transaction(async (tx) => {
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, ids.accommodationId))
                .for('update');
            const started = first();
            await waiting(1);
            running = [started, second()];
            await waiting(2);
        });
        const answers = await Promise.all(running);
        const conversions = await db
            .select({ status: accommodationConversions.status })
            .from(accommodationConversions)
            .where(eq(accommodationConversions.ownerId, ids.userId));
        return { answers, family: (await snapshot()).listing.family, conversions };
    }

    it('the change goes first: the request reads the new family', async () => {
        expect(await inOrder(change, request)).toEqual({
            answers: ['done', ServiceErrorCode.CONVERSION_SOURCES_INVALID],
            family: 'COMPLEX',
            conversions: []
        });
    });

    it('the request goes first: the family is fixed', async () => {
        expect(await inOrder(request, change)).toEqual({
            answers: ['done', ServiceErrorCode.FAMILY_LOCKED],
            family: 'SINGLE',
            conversions: [{ status: 'REQUESTED' }]
        });
    });
});
