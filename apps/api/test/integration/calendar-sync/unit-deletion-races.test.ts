/**
 * Connecting the calendar of a unit, or issuing its export link, while the unit is deleted
 * (HOS-4476): two real connections, in both orders. Whoever enters first finishes, and a deleted
 * unit never keeps a live connection nor a live link.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodations,
    accommodationUnits,
    eq,
    getDb,
    sql
} from '@repo/db';
import { OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import { UnitDeletionService } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { issueCalendarExport } from '../../../src/services/calendar-export/calendar-export.service';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    type SeededComplex,
    seedComplex
} from './unit-calendars.helpers';

let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    restoreIndexes = await allowSeveralUnits();
});
afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});
beforeEach(async () => {
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId });
});

const scope = () => ({ accommodationId: complex.accommodationId, unitId: complex.coral });
const remove = async () => {
    const { error } = await new UnitDeletionService({}).deleteUnit({
        ...scope(),
        actor: {
            id: ownerId,
            roles: [],
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        }
    });
    if (error) throw error;
};
const connect = () =>
    saveIcalConnection({
        ...scope(),
        provider: OccupancySourceEnum.AIRBNB,
        feedUrl: `https://calendars.example.test/${complex.coral}.ics`,
        createdById: ownerId
    });
const issue = () => issueCalendarExport({ ...scope(), ownerId });

const connections = () =>
    getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.unitId, complex.coral));
const links = () =>
    getDb()
        .select()
        .from(accommodationCalendarExport)
        .where(eq(accommodationCalendarExport.unitId, complex.coral));
async function expectDeleted() {
    const [unit] = await getDb()
        .select()
        .from(accommodationUnits)
        .where(eq(accommodationUnits.id, complex.coral));
    expect(unit?.deletedAt).toBeInstanceOf(Date);
}

/** Waits until exactly this many connections of the database are blocked on a lock. */
async function waitForWaiters(count: number): Promise<void> {
    await expect
        .poll(
            async () => {
                const { rows } = await getDb().execute<{ n: number }>(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return rows[0]?.n;
            },
            { timeout: 10_000 }
        )
        .toBe(count);
}

/** Queues both requests on the listing, in this order, and lets them go. */
async function inOrder(
    first: () => Promise<unknown>,
    second: () => Promise<unknown>
): Promise<PromiseSettledResult<unknown>[]> {
    let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await getDb().transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, complex.accommodationId))
            .for('update');
        const one = first();
        one.catch(() => undefined);
        await waitForWaiters(1);
        running = Promise.allSettled([one, second()]);
        await waitForWaiters(2);
    });
    return running ?? [];
}

const DONE = { status: 'fulfilled' };
const GONE = { status: 'rejected', reason: { code: 'NOT_FOUND' } };

describe('connecting a calendar', () => {
    it('first: the deletion turns the new connection off', async () => {
        expect(await inOrder(connect, remove)).toMatchObject([DONE, DONE]);

        await expectDeleted();
        expect(await connections()).toMatchObject([
            { isActive: false, remoteDeletionPendingAt: expect.any(Date) }
        ]);
    });

    it('second: it finds no unit, and saves nothing', async () => {
        expect(await inOrder(remove, connect)).toMatchObject([DONE, GONE]);

        await expectDeleted();
        expect(await connections()).toEqual([]);
    });
});

describe('issuing the export link', () => {
    it('first: the deletion revokes it', async () => {
        expect(await inOrder(issue, remove)).toMatchObject([DONE, DONE]);

        await expectDeleted();
        expect(await links()).toMatchObject([{ revokedAt: expect.any(Date) }]);
    });

    it('second: the link the deletion revoked is not revived', async () => {
        await issue();
        const [before] = await links();

        expect(await inOrder(remove, issue)).toMatchObject([DONE, GONE]);

        await expectDeleted();
        expect(await links()).toMatchObject([
            { revokedAt: expect.any(Date), tokenDigest: before?.tokenDigest }
        ]);
    });
});
