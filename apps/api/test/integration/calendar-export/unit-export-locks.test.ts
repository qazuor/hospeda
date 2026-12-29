/**
 * Issuing a link locks the row of the listing (HOS-4089). These cases interleave it on purpose
 * with the other writers of the listing, on two real connections, to prove that they wait for
 * each other and never deadlock (`40P01`).
 */
import {
    accommodationOccupancyModel,
    accommodations,
    accommodationUnits,
    type DrizzleClient,
    eq,
    getDb,
    listingPurgeModel,
    sql
} from '@repo/db';
import { OccupancySourceEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { issueCalendarExport } from '../../../src/services/calendar-export/calendar-export.service';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { buildUnitPublicationPorts } from '../../../src/utils/listing-publication/unit-ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    allowSeveralUnits,
    type SeededComplex,
    seedComplex
} from '../calendar-sync/unit-calendars.helpers';
import { createOwner } from '../listing-publication/publication-routes.helpers';

let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;
const today = getTodayInMarketTimezone();

beforeAll(async () => {
    await testDb.setup();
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

const issueCoral = () =>
    issueCalendarExport({
        accommodationId: complex.accommodationId,
        unitId: complex.coral,
        ownerId
    });

/** Waits until another connection of this database is blocked on a lock. */
async function waitUntilBlocked(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const { rows } = await getDb().execute<{ blocked: number }>(sql`
            SELECT count(*)::int AS blocked FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if ((rows[0]?.blocked ?? 0) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nothing waited for a lock');
}

/** Runs `first`, lets an issue get blocked behind it, runs `next` and commits. */
async function interleave(steps: {
    readonly first: (tx: DrizzleClient) => Promise<unknown>;
    readonly next: (tx: DrizzleClient) => Promise<unknown>;
}): Promise<string> {
    let issuing: Promise<{ readonly token: string }> | undefined;
    await getDb().transaction(async (rawTx) => {
        const tx = rawTx as DrizzleClient;
        await steps.first(tx);
        issuing = issueCoral();
        issuing.catch(() => undefined);
        await waitUntilBlocked();
        await steps.next(tx);
    });
    return (await (issuing as Promise<{ readonly token: string }>)).token;
}

it('a calendar sync that holds the unit can still write its days', async () => {
    const token = await interleave({
        // The first step of the sync. The issue then holds the listing and waits for the unit.
        first: (tx) =>
            tx
                .select({ id: accommodationUnits.id })
                .from(accommodationUnits)
                .where(eq(accommodationUnits.id, complex.coral))
                .for('update'),
        next: async (tx) => {
            const written = await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                {
                    accommodationId: complex.accommodationId,
                    unitId: complex.coral,
                    source: OccupancySourceEnum.AIRBNB,
                    fromDate: today,
                    rows: [
                        {
                            date: addDaysToDate({ date: today, days: 2 }),
                            externalEventId: 'event-1'
                        }
                    ],
                    createdById: ownerId
                },
                tx
            );
            expect(written.inserted).toBe(1);
        }
    });

    expect(token).toHaveLength(43);
});

it('a publication that holds the listing and its units finishes first', async () => {
    const token = await interleave({
        first: (tx) =>
            buildUnitPublicationPorts({
                tx,
                effectiveSet: async () => {
                    throw new Error('Locking the units does not read the plan');
                }
            }).lockUnits({ listingId: complex.accommodationId }),
        next: async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ status: 'PUBLISHED' })
                .where(eq(accommodationUnits.id, complex.coral));
            await tx
                .update(accommodations)
                .set({ publicationStatus: 'PUBLISHED' })
                .where(eq(accommodations.id, complex.accommodationId));
        }
    });

    expect(token).toHaveLength(43);
});

it('an edit of the listing finishes first', async () => {
    const edit = (name: string) => (tx: DrizzleClient) =>
        tx
            .update(accommodations)
            .set({ name })
            .where(eq(accommodations.id, complex.accommodationId));

    expect(await interleave({ first: edit('One'), next: edit('Two') })).toHaveLength(43);
});

it('a purge finishes first, and the issue is refused for the unit that is gone', async () => {
    const purged = interleave({
        first: (tx) =>
            tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, complex.accommodationId))
                .for('update'),
        next: (tx) =>
            listingPurgeModel.purgeListingContent({
                tx,
                vertical: VerticalEnum.ACCOMMODATION,
                listingId: complex.accommodationId,
                at: new Date()
            })
    });

    // 23503: the foreign key of the unit. A deadlock would be 40P01.
    await expect(purged).rejects.toMatchObject({ cause: { code: '23503' } });
});
