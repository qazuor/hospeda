/**
 * The owner's read of the units of a complex, and the photo of a group as cover, on a real
 * database (HOS-4469). The services open their own transactions, so the rows are committed and
 * deleted afterwards.
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    destinations,
    eq,
    inArray,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import {
    AccommodationUnitGroupService,
    AccommodationUnitReadService
} from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

let groups: AccommodationUnitGroupService;
let service: AccommodationUnitReadService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let other: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;

const setListing = (id: string, values: Partial<typeof accommodations.$inferInsert>) =>
    getServiceTestDb().update(accommodations).set(values).where(eq(accommodations.id, id));

const list = (actor = owner) => service.list({ actor, accommodationId: ids.accommodationId });

async function createGroup(
    name: string,
    unitCount: number,
    { accommodationId = ids.accommodationId, amenityIds = [] as string[] } = {}
) {
    const { data, error } = await groups.create({
        actor: owner,
        accommodationId,
        data: { name, unitCount, price: 19.99 },
        amenityIds
    });
    if (!data) throw new Error(`Not created: ${error?.message}`);
    return data;
}

const publishUnits = (unitIds: readonly string[]) =>
    getServiceTestDb()
        .update(accommodationUnits)
        .set({ status: 'PUBLISHED', firstPublishedAt: new Date() })
        .where(inArray(accommodationUnits.id, [...unitIds]));

beforeAll(() => {
    getServiceTestDb();
    groups = new AccommodationUnitGroupService({ logger: createLoggerMock() });
    service = new AccommodationUnitReadService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    other = await seedAccommodation(db);
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    await setListing(ids.accommodationId, {
        family: 'COMPLEX',
        unitNoun: 'CABIN',
        plannedUnitCount: 12,
        publicationStatus: 'DRAFT'
    });
});

afterEach(async () => {
    const db = getServiceTestDb();
    for (const seeded of [ids, other]) {
        // The photo FK to the group is NO ACTION: the photos go first.
        await db
            .delete(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, seeded.accommodationId));
        await db.delete(accommodations).where(eq(accommodations.id, seeded.accommodationId));
    }
    // A test may leave both listings with the same owner: the users go last.
    for (const seeded of [ids, other]) {
        await db.delete(destinations).where(eq(destinations.id, seeded.destinationId));
        await db.delete(users).where(eq(users.id, seeded.userId));
    }
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('the units of a listing', () => {
    it('come by group, in order, with the amenities of each group', async () => {
        const db = getServiceTestDb();
        const [amenity] = await db
            .insert(amenities)
            .values({ slug: `unit-read-${crypto.randomUUID()}`, type: 'GENERAL_APPLIANCES' })
            .returning();
        const amenityId = amenity?.id ?? '';
        const first = await createGroup('Para 4', 2, { amenityIds: [amenityId] });
        const second = await createGroup('Para 2', 1);
        await db
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, first.units[1]?.id ?? ''));

        const { data } = await list();

        expect(data).toMatchObject({
            ownerId: ids.userId,
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            plannedUnitCount: 12,
            publishedUnits: 0
        });
        expect(data?.groups.map(({ group }) => group.id)).toEqual([
            first.group.id,
            second.group.id
        ]);
        expect(data?.groups.map(({ units }) => units.map(({ id }) => id))).toEqual([
            [first.units[0]?.id],
            [second.units[0]?.id]
        ]);
        expect(data?.groups.map((group) => group.amenityIds)).toEqual([[amenityId], []]);

        await db
            .delete(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, ids.accommodationId));
        await db.delete(amenities).where(eq(amenities.id, amenityId));
    });

    it('tells the first visible photo of each group and what each one still needs (HOS-4025)', async () => {
        const db = getServiceTestDb();
        const complete = await createGroup('Para 4', 1);
        await createGroup('Para 2', 1);
        await db
            .update(accommodationUnitGroups)
            .set({ capacity: 4, bedrooms: 0, bathrooms: 1 })
            .where(eq(accommodationUnitGroups.id, complete.group.id));
        const photo = {
            accommodationId: ids.accommodationId,
            moderationState: 'APPROVED' as const,
            state: 'visible' as const
        };
        const ofGroup = { ...photo, unitGroupId: complete.group.id };
        await db.insert(accommodationMedia).values([
            { ...photo, url: 'https://example.com/listing.jpg', sortOrder: 0 },
            { ...ofGroup, url: 'https://example.com/second.jpg', sortOrder: 2 },
            { ...ofGroup, url: 'https://example.com/first.jpg', sortOrder: 1 },
            {
                ...ofGroup,
                url: 'https://example.com/archived.jpg',
                sortOrder: 0,
                state: 'archived' as const
            }
        ]);

        const { data } = await list();

        expect(data?.groups.map(({ coverUrl, missing }) => ({ coverUrl, missing }))).toEqual([
            { coverUrl: 'https://example.com/first.jpg', missing: [] },
            { coverUrl: null, missing: ['capacity', 'bedrooms', 'bathrooms', 'photo'] }
        ]);
    });

    it('shows as cover only a photo guests can see, and one in review is not missing (HOS-4028)', async () => {
        const first = await createGroup('Para 4', 1);
        const second = await createGroup('Para 2', 1);
        const photo = (unitGroupId: string, name: string, sortOrder: number, state: string) => ({
            accommodationId: ids.accommodationId,
            state: 'visible' as const,
            unitGroupId,
            url: `https://example.com/${name}.jpg`,
            sortOrder,
            moderationState: state as 'APPROVED'
        });
        await getServiceTestDb()
            .insert(accommodationMedia)
            .values([
                photo(first.group.id, 'pending', 0, 'PENDING'),
                photo(first.group.id, 'rejected', 1, 'REJECTED'),
                photo(first.group.id, 'approved', 2, 'APPROVED'),
                photo(second.group.id, 'only-pending', 0, 'PENDING')
            ]);

        const { data } = await list();

        expect(data?.groups.map(({ coverUrl }) => coverUrl)).toEqual([
            'https://example.com/approved.jpg',
            null
        ]);
        for (const { missing } of data?.groups ?? []) expect(missing).not.toContain('photo');
    });

    it('counts what the owner publishes, among all their complexes and this one', async () => {
        const mine = await createGroup('Para 4', 3);
        await setListing(other.accommodationId, {
            ownerId: ids.userId,
            family: 'COMPLEX',
            unitNoun: 'CABIN'
        });
        const elsewhere = await createGroup('Para 2', 2, {
            accommodationId: other.accommodationId
        });
        await publishUnits([...mine.units.slice(1), ...elsewhere.units].map(({ id }) => id));
        for (const id of [ids.accommodationId, other.accommodationId])
            await setListing(id, { publicationStatus: 'PUBLISHED' });

        expect((await list()).data?.publishedUnits).toBe(4);
    });

    it('answers a stranger like a listing that does not exist (AC-2.10)', async () => {
        const stranger = createActor({ permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
        const refusal = { code: 'NOT_FOUND', message: 'accommodation not found' };

        expect((await list(stranger)).error).toMatchObject(refusal);
        expect(
            (await service.list({ actor: owner, accommodationId: crypto.randomUUID() })).error
        ).toMatchObject(refusal);
    });

    it('opens to the owner without write permissions, to an inspector and to staff that edits', async () => {
        const readers = [
            createActor({ id: ids.userId, permissions: [] }),
            createActor({ permissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL] }),
            createActor({ permissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY] })
        ];
        for (const reader of readers) expect((await list(reader)).data?.groups).toEqual([]);
    });

    it('a common listing has none (AC-2.13)', async () => {
        await setListing(ids.accommodationId, {
            family: 'SINGLE',
            unitNoun: null,
            plannedUnitCount: null
        });
        expect((await list()).error).toMatchObject({
            code: 'FAMILY_HAS_NO_UNITS',
            reason: 'FAMILY_HAS_NO_UNITS'
        });
    });
});

describe('the photos of a group (HOS-4028)', () => {
    const photosOf = (groupId: string, actor = owner, accommodationId = ids.accommodationId) =>
        service.listGroupPhotos({ actor, accommodationId, groupId });

    it('come in order with their state, without the archived ones or the ones of others', async () => {
        const { group } = await createGroup('Para 4', 1);
        const sibling = await createGroup('Para 2', 1);
        const base = { accommodationId: ids.accommodationId, state: 'visible' as const };
        const ofGroup = { ...base, unitGroupId: group.id };
        await getServiceTestDb()
            .insert(accommodationMedia)
            .values([
                { ...base, url: 'https://example.com/listing.jpg', sortOrder: 0 },
                {
                    ...base,
                    url: 'https://example.com/sibling.jpg',
                    unitGroupId: sibling.group.id,
                    sortOrder: 0
                },
                {
                    ...ofGroup,
                    url: 'https://example.com/b.jpg',
                    moderationState: 'APPROVED',
                    sortOrder: 2
                },
                {
                    ...ofGroup,
                    url: 'https://example.com/a.jpg',
                    moderationState: 'PENDING',
                    sortOrder: 1
                },
                {
                    ...ofGroup,
                    url: 'https://example.com/old.jpg',
                    state: 'archived',
                    sortOrder: 0
                }
            ]);

        const { data } = await photosOf(group.id);

        expect(data?.map((photo) => [photo.url, photo.moderationState])).toEqual([
            ['https://example.com/a.jpg', 'PENDING'],
            ['https://example.com/b.jpg', 'APPROVED']
        ]);
    });

    it('do not exist for a stranger, nor through another listing', async () => {
        const { group } = await createGroup('Para 4', 1);
        await setListing(other.accommodationId, {
            ownerId: ids.userId,
            family: 'COMPLEX',
            unitNoun: 'CABIN'
        });

        expect((await photosOf(group.id, createActor({ permissions: [] }))).error?.code).toBe(
            'NOT_FOUND'
        );
        expect((await photosOf(group.id, owner, other.accommodationId)).error?.code).toBe(
            'NOT_FOUND'
        );
    });

    it('do not exist when the group or the listing is deleted', async () => {
        const db = getServiceTestDb();
        const deletedAt = new Date();
        const gone = await createGroup('Para 4', 1);
        const live = await createGroup('Para 2', 1);
        await db
            .update(accommodationUnitGroups)
            .set({ deletedAt })
            .where(eq(accommodationUnitGroups.id, gone.group.id));
        expect((await photosOf(gone.group.id)).error?.code).toBe('NOT_FOUND');
        expect((await photosOf(live.group.id)).data).toEqual([]);

        await db
            .update(accommodations)
            .set({ deletedAt })
            .where(eq(accommodations.id, ids.accommodationId));
        expect((await photosOf(live.group.id)).error?.code).toBe('NOT_FOUND');
    });
});

describe('the cover of the listing', () => {
    it('is never the photo of a group, and stays the one it was', async () => {
        const db = getServiceTestDb();
        const { group } = await createGroup('Para 4', 1);
        const photo = {
            accommodationId: ids.accommodationId,
            moderationState: 'APPROVED' as const,
            state: 'visible' as const
        };
        const [cover, general, ofGroup] = await db
            .insert(accommodationMedia)
            .values([
                { ...photo, url: 'https://example.com/a.jpg', isFeatured: true, sortOrder: 0 },
                { ...photo, url: 'https://example.com/b.jpg', sortOrder: 1 },
                { ...photo, url: 'https://example.com/c.jpg', sortOrder: 0, unitGroupId: group.id }
            ])
            .returning();
        const accommodationService = new AccommodationService({ logger: createLoggerMock() });
        const setCover = (mediaId = '') =>
            accommodationService.setFeaturedMedia(owner, {
                accommodationId: ids.accommodationId,
                mediaId
            });
        const featured = async () =>
            (
                await db
                    .select({
                        id: accommodationMedia.id,
                        isFeatured: accommodationMedia.isFeatured
                    })
                    .from(accommodationMedia)
                    .where(eq(accommodationMedia.accommodationId, ids.accommodationId))
            )
                .filter((row) => row.isFeatured)
                .map(({ id }) => id);

        expect((await setCover(ofGroup?.id)).error).toMatchObject({
            code: 'UNIT_PHOTO_CANNOT_BE_COVER',
            reason: 'UNIT_PHOTO_CANNOT_BE_COVER'
        });
        expect(await featured()).toEqual([cover?.id]);

        // A general photo still becomes the cover.
        expect((await setCover(general?.id)).error).toBeUndefined();
        expect(await featured()).toEqual([general?.id]);
    });
});
