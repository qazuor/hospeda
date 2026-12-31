/**
 * The photos of the unit groups on a real database (HOS-4471): their cap under concurrency
 * (AC-3.3), their own order and cover (AC-3.1), and that the gallery of the listing never moves.
 * The services open their own transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    and,
    asc,
    destinations,
    domainEvent,
    eq,
    isNull,
    users
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { AccommodationUnitGroupMediaService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { runWithAdministrativeAuthorization } from '../../../src/utils/administrative-authorization';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { atTheSameTime } from './at-the-same-time';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const url = (name: string) => `https://cdn.example.com/hos55/${name}.jpg`;

let photos: AccommodationUnitGroupMediaService;
let listings: AccommodationService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;
let groupId: string;
let otherGroupId: string;

/** The visible photos of a gallery as `[name, sortOrder]`, in order; `null` is the listing's. */
async function gallery(unitGroupId: string | null): Promise<(readonly [string, number])[]> {
    const rows = await getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(
            and(
                eq(accommodationMedia.accommodationId, ids.accommodationId),
                unitGroupId
                    ? eq(accommodationMedia.unitGroupId, unitGroupId)
                    : isNull(accommodationMedia.unitGroupId),
                eq(accommodationMedia.state, 'visible'),
                isNull(accommodationMedia.deletedAt)
            )
        )
        .orderBy(asc(accommodationMedia.sortOrder));
    return rows.map((row) => [row.url.replace(/^.*\/(.*)\.jpg$/, '$1'), row.sortOrder]);
}

async function photoId(name: string): Promise<string> {
    const [row] = await getServiceTestDb()
        .select({ id: accommodationMedia.id })
        .from(accommodationMedia)
        .where(eq(accommodationMedia.url, url(name)));
    if (!row) throw new Error(`No photo ${name}`);
    return row.id;
}

const add = (name: string, options: { group?: string; maxPhotos?: number; actor?: Actor } = {}) =>
    photos.add({
        actor: options.actor ?? owner,
        accommodationId: ids.accommodationId,
        groupId: options.group ?? groupId,
        media: { url: url(name) },
        maxPhotos: options.maxPhotos ?? 5
    });

async function fill(group: string, count: number, prefix = 'g') {
    for (let index = 0; index < count; index++) {
        const { error } = await add(`${prefix}${index}`, { group });
        if (error) throw new Error(error.message);
    }
}

beforeAll(() => {
    getServiceTestDb();
    photos = new AccommodationUnitGroupMediaService({ logger: createLoggerMock() });
    listings = new AccommodationService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    const { accommodationId } = ids;
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
    const groups = await db
        .insert(accommodationUnitGroups)
        .values([
            { accommodationId, name: 'Para 4' },
            { accommodationId, name: 'Para 2' }
        ])
        .returning();
    groupId = groups[0]?.id ?? '';
    otherGroupId = groups[1]?.id ?? '';
    await db.insert(accommodationMedia).values([
        { accommodationId, url: url('cover'), isFeatured: true, sortOrder: 0 },
        {
            accommodationId,
            url: url('general'),
            sortOrder: 7,
            // Only an approved photo can be made the cover.
            moderationState: 'APPROVED'
        }
    ]);
});

afterEach(async () => {
    const db = getServiceTestDb();
    // The photo FK to the group is NO ACTION: the photos go first.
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

const GENERAL = [
    ['cover', 0],
    ['general', 7]
];

describe('add', () => {
    it('the first photo opens the order of its group, apart from the gallery (AC-3.1)', async () => {
        const first = await add('g0');
        await add('g1');

        expect(first.data?.media).toMatchObject({
            unitGroupId: groupId,
            sortOrder: 0,
            isFeatured: false,
            state: 'visible',
            moderationState: 'APPROVED'
        });
        expect(await gallery(groupId)).toEqual([
            ['g0', 0],
            ['g1', 1]
        ]);
        expect(await gallery(null)).toEqual(GENERAL);
        const [row] = await getServiceTestDb()
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.url, url('g0')));
        expect(row?.uploadedById).toBe(owner.id);
    });

    it('leaves one of two simultaneous uploads out of the last place (AC-3.3)', async () => {
        await fill(groupId, 4);

        const results = await atTheSameTime(ids.accommodationId, [
            () => add('left'),
            () => add('right')
        ]);

        expect(results.filter(({ data }) => data)).toHaveLength(1);
        expect(results.find(({ error }) => error)?.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 }
        });
        expect((await gallery(groupId)).map(([, sortOrder]) => sortOrder)).toEqual([0, 1, 2, 3, 4]);
    });

    it('caps each group apart, whatever the gallery and the other group hold', async () => {
        await fill(groupId, 5);
        await fill(otherGroupId, 5, 'o');

        expect((await add('g5')).error?.code).toBe(ServiceErrorCode.LIMIT_REACHED);
        expect((await add('o5', { group: otherGroupId })).error?.code).toBe(
            ServiceErrorCode.LIMIT_REACHED
        );
        expect(await gallery(groupId)).toHaveLength(5);
        expect(await gallery(otherGroupId)).toHaveLength(5);
    });

    it('does not count an archived photo, and knows the plan without a cap', async () => {
        await fill(groupId, 2);
        await getServiceTestDb()
            .update(accommodationMedia)
            .set({ state: 'archived', archivedAt: new Date() })
            .where(eq(accommodationMedia.url, url('g0')));

        expect((await add('g2', { maxPhotos: 2 })).data).toBeDefined();
        expect((await add('g3', { maxPhotos: 2 })).error?.code).toBe(
            ServiceErrorCode.LIMIT_REACHED
        );
        expect((await add('g3', { maxPhotos: UNLIMITED_LIMIT_VALUE })).data).toBeDefined();
    });

    it('answers 404 for a group that is not live, or of another listing or owner', async () => {
        const db = getServiceTestDb();
        const foreign = await seedAccommodation(db);
        const [alien] = await db
            .insert(accommodationUnitGroups)
            .values({ accommodationId: foreign.accommodationId, name: 'Ajeno' })
            .returning();
        await db
            .update(accommodationUnitGroups)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnitGroups.id, otherGroupId));

        const refused = await Promise.all([
            add('x', { group: otherGroupId }),
            add('x', { group: alien?.id ?? '' }),
            add('x', { actor: createActor({ permissions: owner.permissions }) })
        ]);

        expect(refused.map(({ error }) => error?.code)).toEqual([
            ServiceErrorCode.NOT_FOUND,
            ServiceErrorCode.NOT_FOUND,
            ServiceErrorCode.NOT_FOUND
        ]);
        expect(await gallery(groupId)).toEqual([]);
        await db
            .delete(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, foreign.accommodationId));
        await db.delete(accommodations).where(eq(accommodations.id, foreign.accommodationId));
        await db.delete(destinations).where(eq(destinations.id, foreign.destinationId));
        await db.delete(users).where(eq(users.id, foreign.userId));
    });

    it('sends what support uploads to the approval queue, as in the gallery', async () => {
        const db = getServiceTestDb();
        const [staff] = await db
            .insert(users)
            .values({
                email: `support-${crypto.randomUUID()}@example.test`,
                displayName: 'Support'
            })
            .returning({ id: users.id });
        const support = createActor({
            id: staff?.id ?? '',
            permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
        });

        const { data } = await runWithAdministrativeAuthorization({
            authorization: { action: 'ACC_15', subjectId: owner.id },
            run: () => add('support', { actor: support })
        });

        expect(data?.media.moderationState).toBe('PENDING');
        await db.delete(users).where(eq(users.id, support.id));
    });

    it('refuses the moderation state support chooses', async () => {
        const { error } = await runWithAdministrativeAuthorization({
            authorization: { action: 'ACC_15', subjectId: owner.id },
            run: () =>
                photos.add({
                    actor: createActor({
                        permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
                    }),
                    accommodationId: ids.accommodationId,
                    groupId,
                    media: { url: url('g0'), moderationState: 'APPROVED' as never },
                    maxPhotos: 5
                })
        });

        expect(error).toBeDefined();
        expect(await gallery(groupId)).toEqual([]);
    });

    it('records one edit of the listing, and none when it refuses', async () => {
        const events = () =>
            getServiceTestDb()
                .select({ changes: domainEvent.changes })
                .from(domainEvent)
                .where(eq(domainEvent.entityId, ids.accommodationId));

        await add('g0', { maxPhotos: 1 });
        await add('g1', { maxPhotos: 1 });

        expect(await events()).toEqual([{ changes: [{ field: 'media' }] }]);
    });
});

describe('reorder', () => {
    const reorder = (mediaIds: string[]) =>
        photos.reorder({
            actor: owner,
            accommodationId: ids.accommodationId,
            groupId,
            mediaIds
        });

    it('orders the group and touches nothing else', async () => {
        await fill(groupId, 3);
        await fill(otherGroupId, 2, 'o');

        await reorder([await photoId('g2'), await photoId('g0'), await photoId('g1')]);

        expect((await gallery(groupId)).map(([name]) => name)).toEqual(['g2', 'g0', 'g1']);
        expect(await gallery(otherGroupId)).toEqual([
            ['o0', 0],
            ['o1', 1]
        ]);
        expect(await gallery(null)).toEqual(GENERAL);
    });

    it('records one edit when something moved, and none when nothing did', async () => {
        await fill(groupId, 2);
        const events = async () =>
            (
                await getServiceTestDb()
                    .select({ id: domainEvent.id })
                    .from(domainEvent)
                    .where(eq(domainEvent.entityId, ids.accommodationId))
            ).length;
        const before = await events();

        await reorder([await photoId('g0'), await photoId('g1')]);
        expect(await events()).toBe(before);
        await reorder([await photoId('g1'), await photoId('g0')]);
        expect(await events()).toBe(before + 1);
    });

    it('refuses a list that does not name every photo of the group once', async () => {
        await fill(groupId, 2);
        const [first, second, general] = [
            await photoId('g0'),
            await photoId('g1'),
            await photoId('general')
        ];

        for (const list of [[first], [first, first], [first, second, general], [first, general]]) {
            expect((await reorder(list)).error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        }
        expect((await gallery(groupId)).map(([name]) => name)).toEqual(['g0', 'g1']);
    });
});

describe('the photo endpoints of the listing, on a photo of a group', () => {
    const target = async (name: string) => ({
        accommodationId: ids.accommodationId,
        mediaId: await photoId(name)
    });

    it('removing the cover of the group leaves the next one, and renumbers only the group', async () => {
        await fill(groupId, 3);
        await fill(otherGroupId, 2, 'o');

        const { error } = await listings.removeMedia(owner, await target('g0'));

        expect(error).toBeUndefined();
        expect(await gallery(groupId)).toEqual([
            ['g1', 0],
            ['g2', 1]
        ]);
        expect(await gallery(otherGroupId)).toEqual([
            ['o0', 0],
            ['o1', 1]
        ]);
        expect(await gallery(null)).toEqual(GENERAL);
    });

    it('removing one while another arrives leaves no hole and no repeated place', async () => {
        await fill(groupId, 3);
        const removed = await target('g0');

        await atTheSameTime<unknown>(ids.accommodationId, [
            () => listings.removeMedia(owner, removed),
            () => add('g3')
        ]);

        expect((await gallery(groupId)).map(([, sortOrder]) => sortOrder)).toEqual([0, 1, 2]);
    });

    it('removing a general photo renumbers the gallery and no group', async () => {
        await add('g0');
        await getServiceTestDb()
            .update(accommodationMedia)
            .set({ sortOrder: 9 })
            .where(eq(accommodationMedia.url, url('g0')));

        await listings.removeMedia(owner, await target('cover'));

        expect(await gallery(null)).toEqual([['general', 0]]);
        expect(await gallery(groupId)).toEqual([['g0', 9]]);
    });

    it('restoring one puts it at the end of its group, not of the gallery', async () => {
        await fill(groupId, 3);
        await listings.archiveMedia(owner, await target('g0'));

        await listings.restoreMedia(owner, await target('g0'), undefined, {
            maxUnitPhotos: 5
        });

        expect((await gallery(groupId)).map(([name]) => name)).toEqual(['g1', 'g2', 'g0']);
        expect((await gallery(groupId)).at(-1)?.[1]).toBe(3);
    });

    it('never makes it the cover of the listing (AC-3.6)', async () => {
        await add('g0');

        const { error } = await listings.setFeaturedMedia(owner, await target('g0'));

        expect(error?.code).toBe(ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER);
    });
});

describe('a common listing', () => {
    it('has no groups to add a photo to, and its gallery works as before', async () => {
        await getServiceTestDb()
            .delete(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, ids.accommodationId));
        await getServiceTestDb()
            .update(accommodations)
            .set({ family: 'SINGLE', unitNoun: null })
            .where(eq(accommodations.id, ids.accommodationId));
        const { accommodationId } = ids;

        expect((await add('g0')).error?.code).toBe(ServiceErrorCode.FAMILY_HAS_NO_UNITS);
        await listings.addMedia(owner, { accommodationId, media: { url: url('new') } });
        expect(await gallery(null)).toEqual([...GENERAL, ['new', 8]]);
        await listings.reorderMedia(owner, {
            accommodationId,
            orderedIds: [await photoId('new'), await photoId('general'), await photoId('cover')]
        });
        expect((await gallery(null)).map(([name]) => name)).toEqual(['new', 'general', 'cover']);
        await listings.setFeaturedMedia(owner, {
            accommodationId,
            mediaId: await photoId('general')
        });
        await listings.removeMedia(owner, { accommodationId, mediaId: await photoId('new') });
        const [cover] = await getServiceTestDb()
            .select({ url: accommodationMedia.url })
            .from(accommodationMedia)
            .where(
                and(
                    eq(accommodationMedia.accommodationId, accommodationId),
                    eq(accommodationMedia.isFeatured, true)
                )
            );
        expect(cover?.url).toBe(url('general'));
        expect((await gallery(null)).map(([, sortOrder]) => sortOrder)).toEqual([0, 1]);
    });
});
