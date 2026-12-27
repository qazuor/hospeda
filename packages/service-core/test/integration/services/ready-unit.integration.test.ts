/**
 * HOS-55 U4.1 (HOS-4482, AC-4.1) on a real database: which complexes have a ready unit, and what
 * the publish check answers for them. The photo rules live in SQL, so a mock would not see them.
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    destinations,
    eq,
    users
} from '@repo/db';
import type { Accommodation } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { findAccommodationsWithReadyUnit } from '../../../src/services/accommodation-unit';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let groupId: string;

const insertPhoto = (values: Partial<typeof accommodationMedia.$inferInsert> = {}) =>
    getServiceTestDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: ids.accommodationId,
            unitGroupId: groupId,
            url: 'https://example.com/unit.jpg',
            moderationState: 'APPROVED',
            sortOrder: 0,
            ...values
        });

async function readListing(): Promise<Accommodation> {
    const [row] = await getServiceTestDb()
        .select()
        .from(accommodations)
        .where(eq(accommodations.id, ids.accommodationId));
    return row as unknown as Accommodation;
}

const isReady = async () =>
    (await findAccommodationsWithReadyUnit({ accommodations: [await readListing()] })).has(
        ids.accommodationId
    );

const readMissing = async () =>
    (
        await new AccommodationService({ logger: createLoggerMock() }).readPublishCompleteness({
            accommodation: await readListing()
        })
    ).missing;

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    await db
        .update(accommodations)
        .set({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            extraInfo: {},
            description: 'Seis cabañas con parrilla y bajada propia al río.',
            policies: { minNights: 2 }
        } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, ids.accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({
            accommodationId: ids.accommodationId,
            name: 'Cabaña para 4',
            priceMinor: 4_500_000,
            capacity: 4,
            bedrooms: 0,
            bathrooms: 1
        })
        .returning();
    if (!group) throw new Error('No group');
    groupId = group.id;
    await db.insert(accommodationUnits).values({
        accommodationId: ids.accommodationId,
        unitGroupId: groupId,
        name: 'Cabaña 1'
    });
});

afterEach(async () => {
    const db = getServiceTestDb();
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('findAccommodationsWithReadyUnit', () => {
    it('finds a draft unit whose group has a visible photo', async () => {
        await insertPhoto();

        expect(await isReady()).toBe(true);
    });

    it.each([
        ['archived', { state: 'archived' as const }],
        ['deleted', { deletedAt: new Date() }],
        ['waiting for its remote deletion', { remoteDeletionPendingAt: new Date() }],
        ['of the listing, not of the group', { unitGroupId: null }]
    ])('does not count a photo that is %s', async (_case, values) => {
        await insertPhoto(values);

        expect(await isReady()).toBe(false);
    });

    it('does not count a deleted unit', async () => {
        await insertPhoto();
        await getServiceTestDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.unitGroupId, groupId));

        expect(await isReady()).toBe(false);
    });
});

describe('readPublishCompleteness of a complex (AC-4.1)', () => {
    it('asks for readyUnit and for the cover, which a unit photo is not', async () => {
        expect(await readMissing()).toEqual(['mainImage', 'readyUnit']);

        await insertPhoto();
        expect(await readMissing()).toEqual(['mainImage']);
    });

    it('is complete with a ready unit and a cover, without capacity nor rooms of its own', async () => {
        await insertPhoto();
        await insertPhoto({ unitGroupId: null, isFeatured: true });

        expect(await readMissing()).toEqual([]);
    });
});
