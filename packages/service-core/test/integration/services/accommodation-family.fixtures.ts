/**
 * Fixtures of the change of family (HOS-4474): a listing with units, photos and calendar, and
 * everything the database has of it. The rows are committed, so {@link cleanFamilyListing}
 * deletes them.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationConversions,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    asc,
    destinations,
    domainEvent,
    entitySlugHistory,
    eq,
    users
} from '@repo/db';
import { type AccommodationFamilyHttpBody, OccupancySourceEnum } from '@repo/schemas';
import { getServiceTestDb, seedAccommodation } from './helpers';

type ListingValues = Partial<typeof accommodations.$inferInsert>;

const SECRET = 'https://calendar.test/feed?token=very-secret';
export const DAY = '2030-05-10';

/** The listing of the running test. */
export let ids: Awaited<ReturnType<typeof seedAccommodation>>;

/** What to ask to turn the listing into each family. */
export const TO: Record<'SINGLE' | 'COMPLEX' | 'HOTEL', AccommodationFamilyHttpBody> = {
    SINGLE: { family: 'SINGLE', type: 'CABIN' as never },
    COMPLEX: { family: 'COMPLEX', type: 'CABIN' as never, unitNoun: 'CABIN' },
    HOTEL: { family: 'HOTEL', type: 'HOTEL' as never, unitNoun: 'ROOM' }
};
/** Seeds a common draft without price nor capacity. */
export async function seedFamilyListing() {
    ids = await seedAccommodation(getServiceTestDb());
    await setListing({ type: 'CABIN', publicationStatus: 'DRAFT', price: null, extraInfo: null });
}

/** Deletes what the test committed, but its events: they cannot be deleted by anybody. */
export async function cleanFamilyListing() {
    const db = getServiceTestDb();
    const { accommodationId } = ids;
    await db
        .delete(accommodationConversions)
        .where(eq(accommodationConversions.ownerId, ids.userId));
    await db.delete(entitySlugHistory).where(eq(entitySlugHistory.entityId, accommodationId));
    await db
        .delete(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, accommodationId));
    await db.delete(accommodations).where(eq(accommodations.ownerId, ids.userId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
}

/** Everything a refused request must leave as it was. */
export async function snapshot() {
    const db = getServiceTestDb();
    const id = ids.accommodationId;
    const [listing] = await db.select().from(accommodations).where(eq(accommodations.id, id));
    if (!listing) throw new Error('Listing not found');
    return {
        listing,
        groups: await db
            .select()
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, id))
            .orderBy(asc(accommodationUnitGroups.id)),
        units: await db
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.accommodationId, id))
            .orderBy(asc(accommodationUnits.id)),
        areas: await db
            .select()
            .from(accommodationCommonAreas)
            .where(eq(accommodationCommonAreas.accommodationId, id)),
        media: await db
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, id))
            .orderBy(asc(accommodationMedia.sortOrder)),
        connections: await db
            .select()
            .from(accommodationCalendarSync)
            .where(eq(accommodationCalendarSync.accommodationId, id))
            .orderBy(asc(accommodationCalendarSync.id)),
        exports: await db
            .select()
            .from(accommodationCalendarExport)
            .where(eq(accommodationCalendarExport.accommodationId, id)),
        days: await db
            .select()
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, id))
            .orderBy(asc(accommodationOccupancy.id)),
        slugs: await db.select().from(entitySlugHistory).where(eq(entitySlugHistory.entityId, id)),
        events: await db.select().from(domainEvent).where(eq(domainEvent.entityId, id))
    };
}

export async function setListing(values: ListingValues) {
    await getServiceTestDb()
        .update(accommodations)
        .set(values)
        .where(eq(accommodations.id, ids.accommodationId));
}

export const connection = (
    values: Partial<typeof accommodationCalendarSync.$inferInsert> = {}
) => ({
    accommodationId: ids.accommodationId,
    provider: OccupancySourceEnum.AIRBNB,
    accessTokenCiphertext: SECRET,
    accessTokenIv: 'x',
    accessTokenAuthTag: 'x',
    createdById: ids.userId,
    ...values
});

/** A connection, an export link and two occupied days, of the listing or of one of its units. */
export async function addCalendar(unitId: string | null = null) {
    const db = getServiceTestDb();
    const { accommodationId, userId } = ids;
    await db.insert(accommodationCalendarSync).values(connection({ unitId, feedDigest: 'a' }));
    await db.insert(accommodationCalendarExport).values({
        accommodationId,
        unitId,
        ownerId: userId,
        tokenDigest: crypto.randomUUID()
    });
    await db.insert(accommodationOccupancy).values([
        { accommodationId, unitId, date: DAY, source: 'MANUAL', createdById: userId },
        { accommodationId, unitId, date: '2030-05-11', source: 'AIRBNB', createdById: userId }
    ] as (typeof accommodationOccupancy.$inferInsert)[]);
}

/** Turns the listing into a complex or hotel with a group of two units, an area and photos. */
export async function addUnits(family: 'COMPLEX' | 'HOTEL', saleMode: 'UNIT' | 'BED' = 'UNIT') {
    const db = getServiceTestDb();
    const { accommodationId } = ids;
    const { type, unitNoun } = TO[family];
    await setListing({
        family,
        type,
        unitNoun,
        plannedUnitCount: 6,
        price: { price: 20_000, currency: 'ARS' } as never,
        extraInfo: { capacity: 8, minNights: 2 } as never
    });
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Dormi', saleMode, priceMinor: 2_000_000, capacity: 4 })
        .returning();
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta', sortOrder: 0 } as never)
        .returning();
    if (!group || !area) throw new Error('Fixture failed');
    const units = await db
        .insert(accommodationUnits)
        .values(
            ['Uno', 'Dos'].map((name, sortOrder) => ({
                accommodationId,
                unitGroupId: group.id,
                name,
                sortOrder
            }))
        )
        .returning();
    await db.insert(accommodationMedia).values(
        [{}, { commonAreaId: area.id }, { unitGroupId: group.id }].map((of, sortOrder) => ({
            accommodationId,
            url: `https://example.test/${sortOrder}.jpg`,
            moderationState: 'APPROVED' as const,
            state: 'visible' as const,
            sortOrder,
            ...of
        }))
    );
    return { groupId: group.id, unitId: units[0]?.id ?? '' };
}

/** Records that somebody published the listing once. */
export async function addPublication(actorType: 'admin' | 'delegate' | 'job' | 'owner') {
    await getServiceTestDb()
        .insert(domainEvent)
        .values({
            eventType: 'listing.status_changed',
            entityType: 'accommodation',
            entityId: ids.accommodationId,
            actorType,
            actorId: actorType === 'job' ? null : crypto.randomUUID(),
            changes: [{ field: 'publicationStatus', old: 'DRAFT', new: 'PUBLISHED' }],
            correlationId: crypto.randomUUID()
        } as never);
}

/** Seeds another listing of the same owner, named "Otra ficha", that reads the calendar `a`. */
export async function addOtherListing(family: 'SINGLE' | 'COMPLEX' = 'SINGLE') {
    const db = getServiceTestDb();
    const { listing } = await snapshot();
    const id = crypto.randomUUID();
    const isMulti = family === 'COMPLEX';
    await db.insert(accommodations).values({
        ...listing,
        id,
        slug: `other-${id.slice(0, 8)}`,
        name: 'Otra ficha',
        family,
        unitNoun: isMulti ? 'CABIN' : null
    });
    let unitId: string | null = null;
    if (isMulti) {
        const [group] = await db
            .insert(accommodationUnitGroups)
            .values({ accommodationId: id, name: 'Grupo' })
            .returning();
        const [unit] = await db
            .insert(accommodationUnits)
            .values({ accommodationId: id, unitGroupId: group?.id ?? '', name: 'Tres' })
            .returning();
        unitId = unit?.id ?? null;
    }
    await db
        .insert(accommodationCalendarSync)
        .values(connection({ accommodationId: id, unitId, feedDigest: 'a' }));
}
