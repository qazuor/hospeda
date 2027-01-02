/**
 * Fixtures of the statistics by unit group (HOS-4123): a complex of one owner, and what happens with
 * its groups. The rows are committed, so {@link cleanStatsComplex} deletes them.
 */
import {
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    conversations,
    destinations,
    entityInteractions,
    eq,
    users
} from '@repo/db';
import {
    type ConversationStatusEnum,
    type EntityInteractionKindEnum,
    OccupancySourceEnum
} from '@repo/schemas';
import { getServiceTestDb, seedAccommodation } from './helpers';

/** An instant well inside the window of the suite. */
export const INSIDE = new Date('2030-05-01T15:00:00.000Z');
/** Well before it. */
export const LONG_AGO = new Date('2029-01-01T12:00:00.000Z');

/** The complex of the running test. */
export let ids: Awaited<ReturnType<typeof seedAccommodation>>;

/** The complexes of {@link onAnotherComplex}, until they are deleted. */
const others: (typeof ids)[] = [];

/** Seeds a complex without groups. */
export async function seedStatsComplex() {
    ids = await seedAccommodation(getServiceTestDb());
    await setListing({ family: 'COMPLEX', unitNoun: 'CABIN' });
}

/** Runs the fixtures on the complex of another owner, and comes back to the one of the test. */
export async function onAnotherComplex(fill: () => Promise<void>) {
    const own = ids;
    await seedStatsComplex();
    others.push(ids);
    try {
        await fill();
    } finally {
        ids = own;
    }
}

/** Deletes what the test committed. */
export async function cleanStatsComplex() {
    for (const complex of [ids, ...others.splice(0)]) await deleteComplex(complex);
}

async function deleteComplex({ accommodationId, destinationId, userId }: typeof ids) {
    const db = getServiceTestDb();
    await db.delete(entityInteractions).where(eq(entityInteractions.entityId, accommodationId));
    await db.delete(conversations).where(eq(conversations.accommodationId, accommodationId));
    await db.delete(accommodations).where(eq(accommodations.id, accommodationId));
    await db.delete(destinations).where(eq(destinations.id, destinationId));
    await db.delete(users).where(eq(users.id, userId));
}

export async function addGroup(name: string, sortOrder = 0): Promise<string> {
    const [group] = await getServiceTestDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId: ids.accommodationId, name, sortOrder })
        .returning({ id: accommodationUnitGroups.id });
    return group?.id ?? '';
}

export async function addUnit(
    unitGroupId: string,
    values: Partial<typeof accommodationUnits.$inferInsert> = {}
): Promise<string> {
    const [unit] = await getServiceTestDb()
        .insert(accommodationUnits)
        .values({
            accommodationId: ids.accommodationId,
            unitGroupId,
            name: crypto.randomUUID().slice(0, 8),
            status: 'PUBLISHED',
            firstPublishedAt: LONG_AGO,
            ...values
        })
        .returning({ id: accommodationUnits.id });
    return unit?.id ?? '';
}

export const occupy = (
    unitId: string,
    dates: readonly string[],
    source = OccupancySourceEnum.MANUAL,
    isBlocked = true
) =>
    getServiceTestDb()
        .insert(accommodationOccupancy)
        .values(
            dates.map((date) => ({
                accommodationId: ids.accommodationId,
                unitId,
                date,
                source,
                isBlocked,
                note: 'Juana Pérez',
                createdById: ids.userId
            }))
        );

/** One inquiry, for the groups given; none is a general one. */
export async function ask(
    groupIds: readonly string[] | null,
    values: Partial<typeof conversations.$inferInsert> = {}
): Promise<string> {
    const [row] = await getServiceTestDb()
        .insert(conversations)
        .values({
            accommodationId: ids.accommodationId,
            anonymousName: 'Juana Pérez',
            anonymousEmail: `${crypto.randomUUID()}@guest.test`,
            status: 'PENDING_OWNER' as ConversationStatusEnum,
            createdAt: INSIDE,
            requestedUnits:
                groupIds?.map((unitGroupId) => ({ unitGroupId, name: 'Copiado', count: 2 })) ??
                null,
            ...values
        })
        .returning({ id: conversations.id });
    return row?.id ?? '';
}

export const interact = (
    kind: EntityInteractionKindEnum,
    unitGroupId: string | null,
    { visitorHash = 'v1', occurredAt = INSIDE, entityId = ids.accommodationId } = {}
) =>
    getServiceTestDb().insert(entityInteractions).values({
        entityType: 'ACCOMMODATION',
        entityId,
        kind,
        unitGroupId,
        visitorHash,
        occurredAt
    });

export const setListing = (values: Partial<typeof accommodations.$inferInsert>) =>
    getServiceTestDb()
        .update(accommodations)
        .set(values)
        .where(eq(accommodations.id, ids.accommodationId));
