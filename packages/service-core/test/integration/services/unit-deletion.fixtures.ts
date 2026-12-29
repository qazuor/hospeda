/**
 * Fixtures of the deletion of units (HOS-4475): a published complex of two groups with its photos
 * and calendars. The rows are committed, so {@link cleanDeletionListings} deletes them.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationMedia,
    accommodationOccupancy,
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
import { OccupancySourceEnum } from '@repo/schemas';
import { expect } from 'vitest';
import { getServiceTestDb, seedAccommodation } from './helpers';

/** "Now" of the suite: 23:30 of the 10th in Argentina, already the 11th in UTC. */
export const NOW = new Date('2030-05-11T02:30:00.000Z');
export const YESTERDAY = '2030-05-09';
export const TODAY = '2030-05-10';
export const LATER = '2030-06-20';

const { AIRBNB, MANUAL } = OccupancySourceEnum;
let seeded: Awaited<ReturnType<typeof seedAccommodation>>[] = [];

/** A complex with "Coral" and "Ceibo" in one group and "Aromo", dearer, in another. */
export async function seedDeletionComplex(ownerId?: string) {
    const db = getServiceTestDb();
    const ids = await seedAccommodation(db);
    seeded.push(ids);
    const { accommodationId } = ids;
    await db
        .update(accommodations)
        .set({
            ownerId: ownerId ?? ids.userId,
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            publicationStatus: 'PUBLISHED',
            price: { price: 2_000_000, currency: 'ARS' } as never
        })
        .where(eq(accommodations.id, accommodationId));
    const complete = { accommodationId, bedrooms: 1, bathrooms: 1 };
    const groups = await db
        .insert(accommodationUnitGroups)
        .values([
            { ...complete, name: 'Para 4', capacity: 4, priceMinor: 2_000_000 },
            { ...complete, name: 'Para 6', capacity: 6, priceMinor: 3_000_000, sortOrder: 1 }
        ])
        .returning();
    const idOfGroup = (name: string) => groups.find((group) => group.name === name)?.id ?? '';
    const pair = idOfGroup('Para 4');
    const single = idOfGroup('Para 6');
    const units = await db
        .insert(accommodationUnits)
        .values(
            [
                ['Coral', pair],
                ['Ceibo', pair],
                ['Aromo', single]
            ].map(([name = '', unitGroupId = ''], sortOrder) => ({
                accommodationId,
                unitGroupId,
                name,
                sortOrder,
                status: 'PUBLISHED' as const,
                firstPublishedAt: new Date('2030-01-01T00:00:00Z')
            }))
        )
        .returning();
    const idOf = (name: string) => units.find((unit) => unit.name === name)?.id ?? '';
    const photo = { accommodationId, moderationState: 'APPROVED' as const };
    const cloud = 'https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test';
    await db.insert(accommodationMedia).values([
        { ...photo, url: `${cloud}/cover.jpg`, isFeatured: true, sortOrder: 0 },
        { ...photo, url: `${cloud}/pair.jpg`, unitGroupId: pair, sortOrder: 1 },
        // Before the column existed the id was only in the URL.
        { ...photo, url: `${cloud}/old.jpg`, unitGroupId: single, sortOrder: 2 },
        {
            ...photo,
            url: `${cloud}/archived.jpg`,
            publicId: 'hospeda/test/archived',
            unitGroupId: single,
            state: 'archived',
            sortOrder: 3
        }
    ]);
    return {
        ...ids,
        userId: ownerId ?? ids.userId,
        pair,
        single,
        coral: idOf('Coral'),
        ceibo: idOf('Ceibo'),
        aromo: idOf('Aromo')
    };
}
export type DeletionComplex = Awaited<ReturnType<typeof seedDeletionComplex>>;

/** Seeds a common listing of an owner. */
export async function seedCommon(ownerId: string) {
    const db = getServiceTestDb();
    const ids = await seedAccommodation(db);
    seeded.push(ids);
    await db
        .update(accommodations)
        .set({ ownerId })
        .where(eq(accommodations.id, ids.accommodationId));
    await db.insert(accommodationMedia).values({
        accommodationId: ids.accommodationId,
        url: 'https://example.test/common.jpg',
        moderationState: 'APPROVED',
        sortOrder: 0
    });
    return ids.accommodationId;
}

/** Takes nights of a unit, or of a common listing. */
export async function occupy(
    { accommodationId, userId }: { readonly accommodationId: string; readonly userId: string },
    unitId: string | null,
    dates: readonly string[],
    source = AIRBNB
) {
    await getServiceTestDb()
        .insert(accommodationOccupancy)
        .values(
            dates.map((date) => ({
                accommodationId,
                unitId,
                date,
                source,
                eventTitle: 'Reserva de Juana Pérez',
                note: 'Llega tarde',
                createdById: userId
            }))
        );
}

/** A live connection, an export link, a past night and one of each source in the future. */
export async function addCalendars(
    listing: { readonly accommodationId: string; readonly userId: string },
    unitId: string | null
) {
    const db = getServiceTestDb();
    const { accommodationId, userId } = listing;
    await db.insert(accommodationCalendarSync).values({
        accommodationId,
        unitId,
        provider: AIRBNB,
        accessTokenCiphertext: 'x',
        accessTokenIv: 'x',
        accessTokenAuthTag: 'x',
        createdById: userId
    });
    await db.insert(accommodationCalendarExport).values({
        accommodationId,
        unitId,
        ownerId: userId,
        tokenDigest: crypto.randomUUID()
    });
    await occupy(listing, unitId, [YESTERDAY, TODAY]);
    await occupy(listing, unitId, [LATER], MANUAL);
}

/** Everything a listing has that a deletion could touch. */
export async function snapshot(accommodationId: string) {
    const db = getServiceTestDb();
    const [listing] = await db
        .select()
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId));
    if (!listing) throw new Error('Listing not found');
    return {
        listing,
        groups: await db
            .select()
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, accommodationId))
            .orderBy(asc(accommodationUnitGroups.sortOrder)),
        units: await db
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.accommodationId, accommodationId))
            .orderBy(asc(accommodationUnits.sortOrder)),
        media: await db
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, accommodationId))
            .orderBy(asc(accommodationMedia.sortOrder)),
        connections: await db
            .select()
            .from(accommodationCalendarSync)
            .where(eq(accommodationCalendarSync.accommodationId, accommodationId))
            .orderBy(asc(accommodationCalendarSync.id)),
        exports: await db
            .select()
            .from(accommodationCalendarExport)
            .where(eq(accommodationCalendarExport.accommodationId, accommodationId))
            .orderBy(asc(accommodationCalendarExport.id)),
        days: await db
            .select()
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, accommodationId))
            .orderBy(asc(accommodationOccupancy.id))
    };
}

/** Resolves once this many backends of the database wait for a lock. */
export async function waitForWaiters(count: number): Promise<void> {
    await expect
        .poll(
            async () => {
                const { rows } = await getServiceTestDb().execute<{ n: number }>(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return rows[0]?.n;
            },
            { timeout: 10_000 }
        )
        .toBe(count);
}

/** Deletes what the test committed. */
export async function cleanDeletionListings() {
    const db = getServiceTestDb();
    if (seeded.length === 0) return;
    const of = (key: keyof (typeof seeded)[number]) => seeded.map((ids) => ids[key]);
    const listings = of('accommodationId');
    await db
        .delete(accommodationMedia)
        .where(inArray(accommodationMedia.accommodationId, listings));
    await db.delete(accommodations).where(inArray(accommodations.id, listings));
    await db.delete(destinations).where(inArray(destinations.id, of('destinationId')));
    await db.delete(users).where(inArray(users.id, of('userId')));
    seeded = [];
}
