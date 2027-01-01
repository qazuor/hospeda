/**
 * The common areas of a complex on a real database (HOS-4473): their own changes, the cap of 30,
 * and their photos, which belong to the general gallery (AC-3.5) and outlive the area (AC-3.9).
 * The services open their own transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodationCommonAreas,
    accommodationMedia,
    accommodationMediaModel,
    accommodations,
    accommodationUnitGroups,
    asc,
    destinations,
    eq,
    users
} from '@repo/db';
import {
    MAX_COMMON_AREAS_PER_LISTING,
    PermissionEnum,
    ServiceErrorCode,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { AccommodationCommonAreaService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { atTheSameTime } from './at-the-same-time';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const url = (name: string) => `https://cdn.example.com/hos55/${name}.jpg`;
const POOL = { kind: 'POOL', name: 'Pileta', isPaidExtra: false } as const;

let areas: AccommodationCommonAreaService;
let listings: AccommodationService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let foreign: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;
let poolId: string;
let foreignAreaId: string;

const area = () => ({ actor: owner, accommodationId: ids.accommodationId });

/** Every row of the photos of the listing, in order. */
const rows = () =>
    getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, ids.accommodationId))
        .orderBy(asc(accommodationMedia.sortOrder), asc(accommodationMedia.url));

async function photo(name: string) {
    const row = (await rows()).find((candidate) => candidate.url === url(name));
    if (!row) throw new Error(`No photo ${name}`);
    return row;
}

async function insertPhoto(values: Partial<typeof accommodationMedia.$inferInsert>, name: string) {
    await getServiceTestDb()
        .insert(accommodationMedia)
        .values({ accommodationId: ids.accommodationId, url: url(name), sortOrder: 0, ...values });
}

const add = (name: string, commonAreaId?: string, maxPhotos?: number) =>
    listings.addMedia(
        owner,
        { accommodationId: ids.accommodationId, media: { url: url(name), commonAreaId } },
        undefined,
        maxPhotos === undefined ? undefined : { maxPhotos }
    );

const edit = async (name: string, changes: Record<string, unknown>) =>
    listings.updateMedia(owner, {
        accommodationId: ids.accommodationId,
        mediaId: (await photo(name)).id,
        ...changes
    });

const makeCommon = () =>
    getServiceTestDb()
        .update(accommodations)
        .set({ family: 'SINGLE', unitNoun: null })
        .where(eq(accommodations.id, ids.accommodationId));

beforeAll(() => {
    getServiceTestDb();
    areas = new AccommodationCommonAreaService({ logger: createLoggerMock() });
    listings = new AccommodationService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    foreign = await seedAccommodation(db);
    owner = createActor({ id: ids.userId, permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
    for (const { accommodationId } of [ids, foreign]) {
        // The same owner has both: an area is of a listing, not of an owner.
        await db
            .update(accommodations)
            .set({ family: 'COMPLEX', unitNoun: 'CABIN', ownerId: ids.userId })
            .where(eq(accommodations.id, accommodationId));
    }
    const saved = await db
        .insert(accommodationCommonAreas)
        .values([
            { accommodationId: ids.accommodationId, kind: 'POOL', name: 'Pileta' },
            { accommodationId: foreign.accommodationId, kind: 'POOL', name: 'Ajena' }
        ])
        .returning();
    poolId = saved[0]?.id ?? '';
    foreignAreaId = saved[1]?.id ?? '';
});

afterEach(async () => {
    const db = getServiceTestDb();
    for (const { accommodationId, destinationId } of [ids, foreign]) {
        await db
            .delete(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, accommodationId));
        await db.delete(accommodations).where(eq(accommodations.id, accommodationId));
        await db.delete(destinations).where(eq(destinations.id, destinationId));
    }
    for (const { userId } of [ids, foreign]) await db.delete(users).where(eq(users.id, userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('the areas', () => {
    it('are created last, edited field by field and listed in order with their photos', async () => {
        const grill = await areas.create({
            ...area(),
            data: { kind: 'BARBECUE', name: 'Quincho', description: '', isPaidExtra: true }
        });
        const grillId = grill.data?.id ?? '';
        expect(grill.data).toMatchObject({
            sortOrder: 1,
            description: null,
            schedule: null,
            isPaidExtra: true,
            createdById: owner.id
        });
        await insertPhoto({ commonAreaId: poolId, sortOrder: 4 }, 'late');
        await insertPhoto({ commonAreaId: poolId, sortOrder: 2 }, 'early');
        await insertPhoto(
            { commonAreaId: poolId, state: 'archived', archivedAt: new Date() },
            'archived'
        );
        await insertPhoto({ sortOrder: 3 }, 'front');

        const edited = await areas.patch({
            ...area(),
            areaId: grillId,
            data: { schedule: 'De 9 a 21' }
        });
        expect(edited.data).toMatchObject({
            name: 'Quincho',
            schedule: 'De 9 a 21',
            isPaidExtra: true
        });
        const cleared = await areas.patch({
            ...area(),
            areaId: grillId,
            data: { schedule: null }
        });
        expect(cleared.data?.schedule).toBeNull();

        const { data } = await areas.list(area());
        expect(data?.commonAreas.map(({ area: { name }, mediaIds }) => [name, mediaIds])).toEqual([
            ['Pileta', [(await photo('early')).id, (await photo('late')).id]],
            ['Quincho', []]
        ]);
    });

    it('refreshes when an area was last changed', async () => {
        const old = new Date('2026-01-01T00:00:00.000Z');
        await getServiceTestDb()
            .update(accommodationCommonAreas)
            .set({ updatedAt: old })
            .where(eq(accommodationCommonAreas.id, poolId));

        const { data } = await areas.patch({
            ...area(),
            areaId: poolId,
            data: { name: 'Piscina' }
        });

        expect(data?.updatedAt.getTime()).toBeGreaterThan(old.getTime());
    });

    it('are at most 30, also when two arrive at once', async () => {
        await getServiceTestDb()
            .insert(accommodationCommonAreas)
            .values(
                Array.from({ length: MAX_COMMON_AREAS_PER_LISTING - 2 }, (_, index) => ({
                    accommodationId: ids.accommodationId,
                    kind: 'OTHER' as const,
                    name: `Espacio ${index}`,
                    sortOrder: index + 1
                }))
            );

        const results = await atTheSameTime(ids.accommodationId, [
            () => areas.create({ ...area(), data: POOL }),
            () => areas.create({ ...area(), data: POOL })
        ]);

        expect(results.filter(({ data }) => data)).toHaveLength(1);
        expect(results.find(({ error }) => error)?.error?.code).toBe(
            ServiceErrorCode.VALIDATION_ERROR
        );
        expect((await areas.list(area())).data?.commonAreas).toHaveLength(30);

        // A deleted one gives its place back.
        await areas.remove({ ...area(), areaId: poolId });
        expect((await areas.create({ ...area(), data: POOL })).data).toBeDefined();
    });

    it('do not exist in another listing, once deleted, or for somebody else', async () => {
        const stranger = createActor({ permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
        await areas.remove({ ...area(), areaId: poolId });
        const answers = await Promise.all([
            areas.patch({ ...area(), areaId: foreignAreaId, data: { name: 'X' } }),
            areas.remove({ ...area(), areaId: foreignAreaId }),
            areas.patch({ ...area(), areaId: poolId, data: { name: 'X' } }),
            areas.remove({ ...area(), areaId: poolId }),
            areas.list({ ...area(), actor: stranger }),
            areas.create({ ...area(), actor: stranger, data: POOL })
        ]);

        expect(answers.map(({ error }) => error?.code)).toEqual(
            answers.map(() => ServiceErrorCode.NOT_FOUND)
        );
        const [untouched] = await getServiceTestDb()
            .select()
            .from(accommodationCommonAreas)
            .where(eq(accommodationCommonAreas.id, foreignAreaId));
        expect(untouched).toMatchObject({ name: 'Ajena', deletedAt: null });
    });

    it('are not for a common listing', async () => {
        await makeCommon();
        for (const { error } of [
            await areas.list(area()),
            await areas.create({ ...area(), data: POOL }),
            await areas.remove({ ...area(), areaId: poolId })
        ]) {
            expect(error?.code).toBe(ServiceErrorCode.FAMILY_HAS_NO_UNITS);
        }
    });
});

describe('deleting an area (AC-3.9)', () => {
    it('keeps its photos, the cover and the archived one too, in the same order', async () => {
        await insertPhoto({ commonAreaId: poolId, isFeatured: true, sortOrder: 0 }, 'cover');
        await insertPhoto({ sortOrder: 1 }, 'front');
        await insertPhoto({ commonAreaId: poolId, sortOrder: 2 }, 'pool');
        await insertPhoto(
            { commonAreaId: poolId, sortOrder: 3, state: 'archived', archivedAt: new Date() },
            'winter'
        );
        const before = await rows();

        const { data } = await areas.remove({ ...area(), areaId: poolId });

        expect(data).toEqual({ id: poolId });
        const after = await rows();
        expect(after.map(({ updatedAt: _at, ...row }) => row)).toEqual(
            before.map(({ updatedAt: _at, ...row }) => ({ ...row, commonAreaId: null }))
        );
        const [deleted] = await getServiceTestDb()
            .select()
            .from(accommodationCommonAreas)
            .where(eq(accommodationCommonAreas.id, poolId));
        expect(deleted?.deletedAt).toBeInstanceOf(Date);
        expect(deleted?.deletedById).toBe(owner.id);
    });
});

describe('the photos of an area', () => {
    it('count in the general gallery, and the ones of a group do not (AC-3.5)', async () => {
        const [group] = await getServiceTestDb()
            .insert(accommodationUnitGroups)
            .values({ accommodationId: ids.accommodationId, name: 'Para 4' })
            .returning();
        await add('front');
        await add('pool', poolId);
        await insertPhoto({ unitGroupId: group?.id }, 'cabin');

        const { items, total } = await accommodationMediaModel.findByAccommodation({
            accommodationId: ids.accommodationId,
            owner: 'listing',
            state: 'visible'
        });

        expect(total).toBe(2);
        expect(items.map((item) => item.url)).toEqual([url('front'), url('pool')]);
        expect(await photo('pool')).toMatchObject({ commonAreaId: poolId, sortOrder: 1 });
        // The third of a cap of three: the photo of the group takes no place.
        expect((await add('grill', poolId, 3)).data).toBeDefined();
        expect((await add('extra', poolId, 3)).error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_accommodation', currentCount: 3, maxAllowed: 3 }
        });
    });

    it('leave one of two simultaneous uploads out of the last general place', async () => {
        await add('front');

        const results = await atTheSameTime(ids.accommodationId, [
            () => add('left', poolId, 2),
            () => add('right', undefined, 2)
        ]);

        expect(results.filter(({ data }) => data)).toHaveLength(1);
        expect(results.find(({ error }) => error)?.error?.code).toBe(
            ServiceErrorCode.LIMIT_REACHED
        );
        expect((await rows()).map(({ sortOrder }) => sortOrder)).toEqual([0, 1]);
        expect((await add('free', undefined, UNLIMITED_LIMIT_VALUE)).data).toBeDefined();
    });

    it('take the area alone, lose it with null and keep it when it is not sent', async () => {
        await add('pool');

        expect((await edit('pool', { commonAreaId: poolId })).error).toBeUndefined();
        expect((await photo('pool')).commonAreaId).toBe(poolId);
        await edit('pool', { caption: 'La pileta grande' });
        expect(await photo('pool')).toMatchObject({
            commonAreaId: poolId,
            caption: 'La pileta grande'
        });
        await edit('pool', { commonAreaId: null });
        expect(await photo('pool')).toMatchObject({
            commonAreaId: null,
            caption: 'La pileta grande'
        });
    });

    it('refuse an area of another listing or a deleted one, and change nothing', async () => {
        await add('pool');
        const before = await rows();

        const refused = [
            await add('other', foreignAreaId),
            await edit('pool', { commonAreaId: foreignAreaId, caption: 'Otra foto' })
        ];
        await areas.remove({ ...area(), areaId: poolId });
        refused.push(await add('late', poolId), await edit('pool', { commonAreaId: poolId }));

        expect(refused.map(({ error }) => error?.code)).toEqual(
            refused.map(() => ServiceErrorCode.NOT_FOUND)
        );
        expect(await rows()).toEqual(before);
    });

    it('never keep an area that is being deleted at the same time', async () => {
        await add('pool');

        await atTheSameTime<unknown>(ids.accommodationId, [
            () => areas.remove({ ...area(), areaId: poolId }),
            () => edit('pool', { commonAreaId: poolId }),
            () => add('new', poolId)
        ]);

        expect((await rows()).filter(({ commonAreaId }) => commonAreaId)).toEqual([]);
    });

    it('the photo of a group cannot have an area', async () => {
        const [group] = await getServiceTestDb()
            .insert(accommodationUnitGroups)
            .values({ accommodationId: ids.accommodationId, name: 'Para 4' })
            .returning();
        await insertPhoto({ unitGroupId: group?.id }, 'cabin');

        const { error } = await edit('cabin', { commonAreaId: poolId });

        expect(error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect((await photo('cabin')).commonAreaId).toBeNull();
    });
});

describe('the cover of the listing (HOS-4048)', () => {
    const makeCover = async (name: string) =>
        listings.setFeaturedMedia(owner, {
            accommodationId: ids.accommodationId,
            mediaId: (await photo(name)).id
        });

    it('is never the photo of an area, which can be once it has none', async () => {
        await add('front');
        await add('pool', poolId);
        await makeCover('front');

        const { error } = await makeCover('pool');

        expect(error).toMatchObject({
            code: ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER,
            reason: ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER
        });
        expect([(await photo('front')).isFeatured, (await photo('pool')).isFeatured]).toEqual([
            true,
            false
        ]);

        await edit('pool', { commonAreaId: null });
        expect((await makeCover('pool')).error).toBeUndefined();
    });

    it('takes no area, and neither does the photo waiting to replace it', async () => {
        await insertPhoto({ isFeatured: true }, 'cover');
        await insertPhoto({ isCoverProposal: true, moderationState: 'PENDING' }, 'proposal');
        const before = await rows();

        for (const name of ['cover', 'proposal']) {
            expect((await edit(name, { commonAreaId: poolId, alt: 'X' })).error?.code).toBe(
                ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER
            );
        }
        expect(await rows()).toEqual(before);
        expect((await edit('cover', { alt: 'Frente' })).error).toBeUndefined();
    });

    it('is not the photo of an area when both changes arrive at once', async () => {
        await add('pool');

        await Promise.all([makeCover('pool'), edit('pool', { commonAreaId: poolId })]);

        const { isFeatured, commonAreaId } = await photo('pool');
        expect(isFeatured && commonAreaId !== null).toBe(false);
        expect(isFeatured || commonAreaId !== null).toBe(true);
    });
});

describe('a common listing', () => {
    it('is told apart by what getById answers, which the route reads the cap by', async () => {
        const family = async () =>
            ((await listings.getById(owner, ids.accommodationId)).data as { family?: string })
                ?.family;

        expect(await family()).toBe('COMPLEX');
        await makeCommon();
        expect(await family()).toBe('SINGLE');
    });

    it('adds and edits photos as before, whatever cap comes along', async () => {
        await makeCommon();

        expect((await add('one', undefined, 1)).data?.media).toMatchObject({ sortOrder: 0 });
        expect((await add('two', undefined, 1)).data?.media).toMatchObject({ sortOrder: 1 });
        expect((await edit('one', { alt: 'Frente' })).error).toBeUndefined();
        expect(await photo('one')).toMatchObject({ alt: 'Frente', commonAreaId: null });
    });

    it('answers 404 to an area: it has none', async () => {
        await getServiceTestDb()
            .update(accommodationCommonAreas)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationCommonAreas.id, poolId));
        await makeCommon();
        await add('one');

        expect((await add('two', poolId)).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect((await edit('one', { commonAreaId: poolId })).error?.code).toBe(
            ServiceErrorCode.NOT_FOUND
        );
        expect(await rows()).toHaveLength(1);
    });
});
