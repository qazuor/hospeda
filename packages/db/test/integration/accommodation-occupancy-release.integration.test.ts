/**
 * Integration test: `deleteReleasableByDates` (HOS-4609). A host may free the
 * days of a calendar that is no longer connected; a connected calendar's days
 * (even a failing one) must survive the same request.
 */
import { CalendarSyncStatusEnum, OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationOccupancyModel } from '../../src/models/accommodation/accommodationOccupancy.model.ts';
import {
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    destinations,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

const SYNC_SOURCES = [
    OccupancySourceEnum.GOOGLE_CALENDAR,
    OccupancySourceEnum.AIRBNB,
    OccupancySourceEnum.BOOKING,
    OccupancySourceEnum.OTHER
] as const;
const DATES = ['2027-03-01', '2027-03-02'];

/** Inserts a minimal owner + destination + accommodation fixture and returns their ids. */
async function seedAccommodation(tx: DrizzleClient, slugSuffix: string) {
    const ownerPayload = testData.user({ role: 'HOST' });
    const [owner] = await tx.insert(users).values(ownerPayload).returning();
    if (!owner) throw new Error('Failed to insert owner');

    const destinationPayload = testData.destination({ ownerId: owner.id });
    const [destination] = await tx.insert(destinations).values(destinationPayload).returning();
    if (!destination) throw new Error('Failed to insert destination');

    const uid = crypto.randomUUID().slice(0, 8);
    const [accommodation] = await tx
        .insert(accommodations)
        .values({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1,
            ownerId: owner.id,
            destinationId: destination.id,
            slug: `hos4609-release-${slugSuffix}-${uid}`,
            name: 'HOS-4609 Release Test',
            summary: 'Releasing days of a disconnected calendar.',
            type: 'HOUSE',
            description: 'Accommodation inserted for the HOS-4609 release test.'
        })
        .returning();
    if (!accommodation) throw new Error('Failed to insert accommodation');

    return { owner, destination, accommodation };
}

/** Blocks `DATES` for each source. */
async function block(
    tx: DrizzleClient,
    accommodationId: string,
    createdById: string,
    sources: readonly OccupancySourceEnum[]
) {
    await tx
        .insert(accommodationOccupancy)
        .values(
            sources.flatMap((source) =>
                DATES.map((date) => ({ accommodationId, date, source, createdById }))
            )
        );
}

/** Adds a connection row for a provider. */
async function connect(
    tx: DrizzleClient,
    accommodationId: string,
    createdById: string,
    provider: OccupancySourceEnum,
    isActive: boolean
) {
    await tx.insert(accommodationCalendarSync).values({
        accommodationId,
        provider,
        isActive,
        lastSyncStatus: CalendarSyncStatusEnum.ERROR,
        accessTokenCiphertext: 'x',
        accessTokenIv: 'x',
        accessTokenAuthTag: 'x',
        createdById
    });
}

const remaining = async (tx: DrizzleClient, accommodationId: string) => {
    const rows = await new AccommodationOccupancyModel().findByAccommodation(
        { accommodationId },
        tx
    );
    return [...new Set(rows.map((row) => row.source))].sort();
};

describe('AccommodationOccupancyModel.deleteReleasableByDates (HOS-4609)', () => {
    for (const source of SYNC_SOURCES) {
        it(`keeps ${source} days while connected (even failing) and frees them once disconnected`, async () => {
            await withTestTransaction(async (tx) => {
                const { owner, accommodation } = await seedAccommodation(tx, 'per-source');
                const model = new AccommodationOccupancyModel();
                const params = {
                    accommodationId: accommodation.id,
                    dates: DATES,
                    sources: [source]
                };
                await block(tx, accommodation.id, owner.id, [source]);
                await connect(tx, accommodation.id, owner.id, source, true);

                expect(await model.deleteReleasableByDates(params, tx)).toBe(0);

                await tx.update(accommodationCalendarSync).set({ isActive: false });
                expect(await model.deleteReleasableByDates(params, tx)).toBe(DATES.length);
            });
        });
    }

    it('frees only disconnected and never-connected rows in a mixed range, keeping manual', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation } = await seedAccommodation(tx, 'mixed');
            const other = await seedAccommodation(tx, 'mixed-other');
            const model = new AccommodationOccupancyModel();
            await block(tx, accommodation.id, owner.id, [
                OccupancySourceEnum.MANUAL,
                ...SYNC_SOURCES
            ]);
            await block(tx, other.accommodation.id, other.owner.id, [OccupancySourceEnum.AIRBNB]);
            const own = [tx, accommodation.id, owner.id] as const;
            await connect(...own, OccupancySourceEnum.GOOGLE_CALENDAR, true);
            await connect(...own, OccupancySourceEnum.AIRBNB, false);
            // An active connection of ANOTHER listing must not protect this one.
            await connect(
                tx,
                other.accommodation.id,
                other.owner.id,
                OccupancySourceEnum.BOOKING,
                true
            );

            await model.deleteReleasableByDates(
                { accommodationId: accommodation.id, dates: DATES, sources: [...SYNC_SOURCES] },
                tx
            );

            expect(await remaining(tx, accommodation.id)).toEqual(['GOOGLE_CALENDAR', 'MANUAL']);
            expect(await remaining(tx, other.accommodation.id)).toEqual(['AIRBNB']);
        });
    });

    it('frees 10 to 15 and keeps the manual block and its note on the 12th', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation } = await seedAccommodation(tx, 'range-note');
            const model = new AccommodationOccupancyModel();
            const row = { accommodationId: accommodation.id, createdById: owner.id };
            await tx.insert(accommodationOccupancy).values([
                { ...row, date: '2027-03-10', source: OccupancySourceEnum.AIRBNB },
                {
                    ...row,
                    date: '2027-03-12',
                    source: OccupancySourceEnum.MANUAL,
                    note: 'Reserved'
                },
                { ...row, date: '2027-03-12', source: OccupancySourceEnum.AIRBNB },
                { ...row, date: '2027-03-15', source: OccupancySourceEnum.AIRBNB }
            ]);

            await model.deleteReleasableByDates(
                {
                    accommodationId: accommodation.id,
                    dates: [10, 11, 12, 13, 14, 15].map((day) => `2027-03-${day}`),
                    sources: [OccupancySourceEnum.AIRBNB]
                },
                tx
            );

            const rows = await model.findByAccommodation({ accommodationId: accommodation.id }, tx);
            expect(rows.map(({ date, source, note }) => ({ date, source, note }))).toEqual([
                { date: '2027-03-12', source: 'MANUAL', note: 'Reserved' }
            ]);
        });
    });

    it('deletes only the named sources, and never past the connected test', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation } = await seedAccommodation(tx, 'narrow');
            const model = new AccommodationOccupancyModel();
            await block(tx, accommodation.id, owner.id, [
                OccupancySourceEnum.MANUAL,
                OccupancySourceEnum.AIRBNB,
                OccupancySourceEnum.BOOKING
            ]);
            await connect(tx, accommodation.id, owner.id, OccupancySourceEnum.BOOKING, true);
            const params = { accommodationId: accommodation.id, dates: DATES };

            await model.deleteReleasableByDates(
                { ...params, sources: [OccupancySourceEnum.BOOKING, OccupancySourceEnum.AIRBNB] },
                tx
            );

            expect(await remaining(tx, accommodation.id)).toEqual(['BOOKING', 'MANUAL']);
        });
    });
});
