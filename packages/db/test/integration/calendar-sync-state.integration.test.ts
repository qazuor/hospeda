/**
 * Integration test: what a calendar sync run may record (HOS-4102).
 *
 * The interleavings of whole runs are tested in `apps/api`. Here, the conditions of the write one
 * by one, and the order the jobs go in.
 */
import { CalendarEventScopeEnum, CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationCalendarSyncModel } from '../../src/models/accommodation/accommodationCalendarSync.model.ts';
import { AccommodationOccupancyModel } from '../../src/models/accommodation/accommodationOccupancy.model.ts';
import { accommodationCalendarSync } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { seedListing, seedOwner } from './support/accommodation-units.ts';

const { GOOGLE_CALENDAR } = OccupancySourceEnum;
const { OK, ERROR, PENDING } = CalendarSyncStatusEnum;
const model = new AccommodationCalendarSyncModel();
const began = new Date('2027-01-01T12:00:00Z');
const later = new Date('2027-01-01T12:00:01Z');

afterAll(async () => {
    await closeTestPool();
});

async function seedConnection(tx: DrizzleClient) {
    const owner = await seedOwner({ db: tx });
    const accommodationId = await seedListing({ db: tx, owner, family: 'SINGLE' });
    const connection = await model.upsertConnection(
        {
            accommodationId,
            unitId: null,
            provider: GOOGLE_CALENDAR,
            externalCalendarId: 'primary',
            accessTokenCiphertext: 'access',
            accessTokenIv: 'iv-access',
            accessTokenAuthTag: 'tag',
            refreshTokenCiphertext: 'refresh',
            refreshTokenIv: 'iv-refresh',
            refreshTokenAuthTag: 'tag',
            createdById: owner.ownerId
        },
        tx
    );
    return { accommodationId, ownerId: owner.ownerId, connection };
}

/** What the run read of {@link seedConnection}. */
const source = {
    credentialMark: { accessTokenIv: 'iv-access', refreshTokenIv: 'iv-refresh' },
    onlyIfCalendarId: 'primary',
    onlyIfEventScope: CalendarEventScopeEnum.ALL
};

const CHANGES = {
    'it was closed': { isActive: false },
    'its credential is another': {
        accessTokenIv: 'iv-access-2',
        refreshTokenIv: 'iv-refresh-2'
    },
    'its calendar is another': { externalCalendarId: 'another' },
    'its scope is another': { eventScope: CalendarEventScopeEnum.BUSY_ONLY },
    'a later run ended': { lastSyncAt: later },
    'one that began with it ended': { lastSyncAt: began }
} as const;

describe('what a run may record (HOS-4102)', () => {
    it.each(
        Object.entries(CHANGES)
    )('neither the outcome nor the days when %s', async (_name, change) => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, ownerId, connection } = await seedConnection(tx);
            await tx
                .update(accommodationCalendarSync)
                .set(change)
                .where(eq(accommodationCalendarSync.id, connection.id));
            const before = await model.findById(connection.id, tx);

            for (const lastSyncStatus of [OK, ERROR]) {
                expect(
                    await model.updateSyncState(
                        {
                            ...source,
                            connectionId: connection.id,
                            lastSyncAt: began,
                            lastSyncStatus
                        },
                        tx
                    )
                ).toBeNull();
            }
            const written = await new AccommodationOccupancyModel().replaceFutureSyncOccupancy(
                {
                    ...source,
                    accommodationId,
                    unitId: null,
                    source: GOOGLE_CALENDAR,
                    fromDate: '2027-01-01',
                    rows: [{ date: '2027-01-02', externalEventId: 'event' }],
                    createdById: ownerId,
                    runStartedAt: began
                },
                tx
            );

            expect(written).toMatchObject({ inserted: 0, aborted: true });
            expect(await model.findById(connection.id, tx)).toEqual(before);
        });
    });

    it('the write tells the status it replaced', async () => {
        await withTestTransaction(async (tx) => {
            const { connection } = await seedConnection(tx);
            let time = began.getTime();
            const record = (lastSyncStatus: CalendarSyncStatusEnum) => {
                time += 1;
                const lastSyncAt = new Date(time);
                return model.updateSyncState(
                    { ...source, connectionId: connection.id, lastSyncAt, lastSyncStatus },
                    tx
                );
            };

            expect(await record(ERROR)).toMatchObject({
                id: connection.id,
                lastSyncStatus: ERROR,
                previousSyncStatus: PENDING
            });
            expect(await record(ERROR)).toMatchObject({ previousSyncStatus: ERROR });
            expect(await record(OK)).toMatchObject({ previousSyncStatus: ERROR });
            expect(await record(ERROR)).toMatchObject({ previousSyncStatus: OK });
        });
    });
});

describe('the order of the jobs (HOS-4102)', () => {
    it('never synced first, then the oldest, and the id breaks a tie', async () => {
        await withTestTransaction(async (tx) => {
            const ids: string[] = [];
            for (const lastSyncAt of [later, null, began, null, began]) {
                const { connection } = await seedConnection(tx);
                await tx
                    .update(accommodationCalendarSync)
                    .set({ lastSyncAt })
                    .where(eq(accommodationCalendarSync.id, connection.id));
                ids.push(connection.id);
            }
            const [newest, neverA, oldA, neverB, oldB] = ids as [
                string,
                string,
                string,
                string,
                string
            ];

            const found = await model.findAllActiveByProvider({ provider: GOOGLE_CALENDAR }, tx);

            expect(found.map(({ id }) => id).filter((id) => ids.includes(id))).toEqual([
                ...[neverA, neverB].sort(),
                ...[oldA, oldB].sort(),
                newest
            ]);
        });
    });
});
