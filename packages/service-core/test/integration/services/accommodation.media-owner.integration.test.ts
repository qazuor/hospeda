/**
 * Integration test: the photos of a unit group never reach the gallery, the cover, the cards
 * or the ordering of the listing (HOS-4018, AC-3.4, service part).
 *
 * The service opens its own transactions, so the rows are committed and deleted afterwards.
 */
import {
    AccommodationMediaModel,
    AccommodationModel,
    accommodationCommonAreas,
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    asc,
    destinations,
    eq,
    users
} from '@repo/db';
import { EntityTypeEnum, type UserBookmark } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    attachComposedMedia,
    attachComposedMediaList
} from '../../../src/services/accommodation/accommodation.media-read';
import { getAccommodationMediaForReader } from '../../../src/services/accommodation/accommodation.media-reader';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { enrichBookmarksWithEntityInfo } from '../../../src/services/userBookmark/userBookmark.enrichment';
import { createSuperAdminActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const url = (name: string) => `https://cdn.example.com/hos55/${name}.jpg`;

/** The general photos in their order: the cover, a gallery photo and one of a common area. */
const GENERAL = [url('cover'), url('general'), url('area')];

let service: AccommodationService;
let ids: { userId: string; destinationId: string; accommodationId: string };
let groupId: string;
let areaId: string;

beforeAll(() => {
    getServiceTestDb();
    service = new AccommodationService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    const { accommodationId } = ids;
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Cabaña para 4' })
        .returning();
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    if (!group || !area) throw new Error('Failed to insert the complex');
    groupId = group.id;
    areaId = area.id;
    const photo = { accommodationId, moderationState: 'APPROVED' as const };
    // The group photos sort before, between and far after the general ones.
    await db.insert(accommodationMedia).values([
        { ...photo, url: url('cover'), isFeatured: true, sortOrder: 1 },
        { ...photo, url: url('general'), sortOrder: 3 },
        { ...photo, url: url('area'), commonAreaId: areaId, sortOrder: 5 },
        { ...photo, url: url('group-first'), unitGroupId: groupId, sortOrder: 0 },
        { ...photo, url: url('group-second'), unitGroupId: groupId, sortOrder: 40 }
    ]);
});

afterEach(async () => {
    const db = getServiceTestDb();
    // The photo FKs to the group and the area are NO ACTION: the photos go first.
    await db
        .delete(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, ids.accommodationId));
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

const actor = createSuperAdminActor();

/** The live photos of the listing or of the group, as `[url, sortOrder]`, in order. */
async function stored(owner: 'listing' | 'group'): Promise<readonly [string, number][]> {
    const rows = await getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, ids.accommodationId))
        .orderBy(asc(accommodationMedia.sortOrder));
    return rows
        .filter((row) => row.deletedAt === null)
        .filter((row) => (row.unitGroupId === null) === (owner === 'listing'))
        .map((row) => [row.url, row.sortOrder]);
}

const GROUP_UNTOUCHED = [
    [url('group-first'), 0],
    [url('group-second'), 40]
];

async function photoId(name: string): Promise<string> {
    const [row] = await getServiceTestDb()
        .select({ id: accommodationMedia.id })
        .from(accommodationMedia)
        .where(eq(accommodationMedia.url, url(name)));
    if (!row) throw new Error(`No photo ${name}`);
    return row.id;
}

describe('reads of a listing with photos of unit groups (AC-3.4)', () => {
    it('compose the cover and the gallery without them, for one listing and for a list', async () => {
        const entity = await new AccommodationModel().findById(ids.accommodationId);
        if (!entity) throw new Error('No accommodation');
        const mediaModel = new AccommodationMediaModel();

        const one = await attachComposedMedia({ entity, mediaModel });
        const [listed] = await attachComposedMediaList({ items: [entity], mediaModel });

        for (const read of [one, listed]) {
            expect(read?.media?.featuredImage?.url).toBe(url('cover'));
            expect(read?.media?.gallery?.map((image) => image.url)).toEqual([
                url('general'),
                url('area')
            ]);
        }
    });

    it('list only the general photos in the editor of the owner and of the staff', async () => {
        const reader = await getAccommodationMediaForReader({
            actor,
            accommodationId: ids.accommodationId
        });
        const listed = await service.adminGetMedia(actor, { accommodationId: ids.accommodationId });

        expect(reader.map((row) => row.url)).toEqual(GENERAL);
        expect(listed.data?.media.map((row) => row.url)).toEqual(GENERAL);
    });

    it('do not count a group photo as the photo a listing needs to be published', async () => {
        const accommodation = await new AccommodationModel().findById(ids.accommodationId);
        if (!accommodation) throw new Error('No accommodation');
        const withGeneral = await service.readPublishCompleteness({ accommodation });
        await getServiceTestDb()
            .delete(accommodationMedia)
            .where(eq(accommodationMedia.isFeatured, true));
        for (const name of ['general', 'area']) {
            await getServiceTestDb()
                .delete(accommodationMedia)
                .where(eq(accommodationMedia.url, url(name)));
        }
        const onlyGroup = await service.readPublishCompleteness({ accommodation });

        expect(withGeneral.missing).not.toContain('mainImage');
        expect(onlyGroup.missing).toContain('mainImage');
        expect(onlyGroup.complete).toBe(false);
    });

    it('give a bookmark the cover of the listing', async () => {
        const bookmark = {
            id: crypto.randomUUID(),
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityId: ids.accommodationId
        } as UserBookmark;
        const [enriched] = await enrichBookmarksWithEntityInfo([bookmark]);
        expect(enriched?.entityImage).toBe(url('cover'));
    });
});

describe('writes on the general gallery of a listing with units', () => {
    it('reorder it by its own photos, and leave the groups as they were', async () => {
        const orderedIds = [
            await photoId('area'),
            await photoId('cover'),
            await photoId('general')
        ];
        const result = await service.reorderMedia(actor, {
            accommodationId: ids.accommodationId,
            orderedIds
        });

        expect(result.error).toBeUndefined();
        expect(await stored('listing')).toEqual([
            [url('area'), 0],
            [url('cover'), 1],
            [url('general'), 2]
        ]);
        expect(await stored('group')).toEqual(GROUP_UNTOUCHED);
    });

    it('renumber only the general photos after deleting one', async () => {
        const result = await service.removeMedia(actor, {
            accommodationId: ids.accommodationId,
            mediaId: await photoId('general')
        });

        expect(result.error).toBeUndefined();
        expect(await stored('listing')).toEqual([
            [url('cover'), 0],
            [url('area'), 1]
        ]);
        expect(await stored('group')).toEqual(GROUP_UNTOUCHED);
    });

    it('put a new photo, a restored one and a new cover after the last general photo', async () => {
        const { accommodationId } = ids;
        // Each new photo stores who loaded it (HOS-4144), so the actor must be a real user.
        const uploader = { ...actor, id: ids.userId };
        const added = await service.addMedia(uploader, {
            accommodationId,
            media: { url: url('added') }
        });
        expect(added.data?.media.sortOrder).toBe(6);

        const mediaId = await photoId('general');
        await service.archiveMedia(uploader, { accommodationId, mediaId });
        const restored = await service.restoreMedia(uploader, { accommodationId, mediaId });
        expect(restored.data?.media.sortOrder).toBe(7);

        const cover = await service.addFeaturedMedia(uploader, {
            accommodationId,
            media: { url: url('new-cover') }
        });
        expect(cover.data?.media.sortOrder).toBe(8);
        expect(await stored('group')).toEqual(GROUP_UNTOUCHED);
    });
});
