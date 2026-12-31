/**
 * HOS-55 U13.9 — merging listings brings their photos to one gallery with one cover (AC-18.20),
 * against PostgreSQL. Where each photo goes is in `photo-placement.test.ts`.
 */
import { accommodationConversions, accommodationMedia, asc, eq, inArray } from '@repo/db';
import { type ConversionPlan, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AccommodationConversionService,
    APPLY_CONVERSION_STEPS,
    computeConversionPlanHash,
    readConversionSource
} from '../../../src/services/accommodation-conversion';
import { flagsOn } from './accommodation-conversion.helpers';
import { arrange, cleanConversions, NOW } from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
    // The media providers go out through `fetch` or `https`: nothing here may ask them.
    fetchSpy = vi.fn(async () => {
        throw new Error('No provider may be called');
    });
    vi.stubGlobal('fetch', fetchSpy);
});
afterEach(async () => {
    vi.unstubAllGlobals();
    await cleanConversions();
});
afterAll(closeServiceTestPool);

const photosOf = (ids: readonly string[]) =>
    getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(inArray(accommodationMedia.accommodationId, [...ids]))
        .orderBy(asc(accommodationMedia.sortOrder), asc(accommodationMedia.id));
type Photo = Awaited<ReturnType<typeof photosOf>>[number];

/** Gives a listing two more photos after its cover, and one archived before. */
const morePhotos = (accommodationId: string) =>
    getServiceTestDb()
        .insert(accommodationMedia)
        .values(
            [1, 2, 3].map((sortOrder) => ({
                accommodationId,
                url: `https://example.com/${crypto.randomUUID()}.jpg`,
                moderationState: 'APPROVED' as const,
                sortOrder,
                ...(sortOrder === 3
                    ? { state: 'archived' as const, archivedAt: new Date('2026-01-01') }
                    : {})
            }))
        );

/**
 * A target with a cover and one photo, and two origins with a cover, two photos and an archived
 * one. The first photo of each origin after its cover goes to its group; the rest, to the gallery.
 * The cover of the plan is a photo of the first origin: by default, the one it had.
 */
async function threeCovers(chosen = 0) {
    const { ownerId, targetId: otherId } = await arrange();
    let photos: Record<string, Photo[]> = {};
    let listings: readonly string[] = [];
    const world = await arrange({
        kind: 'MERGE',
        origins: 2,
        ownerId,
        prepare: async (ids) => {
            listings = ids;
            for (const id of ids.slice(1)) await morePhotos(id);
            for (const id of ids) photos = { ...photos, [id]: await photosOf([id]) };
        },
        choose: (plan) => {
            const [, first, second] = listings;
            const own = [first, second].map((id) => photos[id ?? '']?.[1]?.id);
            return {
                ...plan,
                coverPhotoId: photos[first ?? '']?.[chosen]?.id as never,
                photos: plan.photos.map((place) => {
                    const { photoId } = place;
                    const inTarget = photos[listings[0] ?? '']?.some(({ id }) => id === photoId);
                    if (place.destination === 'ARCHIVED' || inTarget) return place;
                    const groupId = plan.groups.find(
                        ({ sourceListingId }) =>
                            sourceListingId === [first, second][own.indexOf(photoId)]
                    )?.id;
                    return own.includes(photoId) && groupId
                        ? { destination: 'GROUP', photoId, groupId }
                        : { destination: 'GENERAL', photoId };
                })
            };
        }
    });
    const [target, first, second] = listings.map((id) => photos[id] ?? []) as [
        Photo[],
        Photo[],
        Photo[]
    ];
    const { groups } = (await world.read()).conversion.plan as {
        groups: { id: string; sourceListingId: string }[];
    };
    const groupOf = (index: number) =>
        groups.find(({ sourceListingId }) => sourceListingId === listings[index])?.id ?? null;
    return { ...world, otherId, listings, target, first, second, groupOf };
}

describe('three listings, each with its cover', () => {
    it('end with the chosen one, and the others are common photos (AC-18.20)', async () => {
        const world = await threeCovers();
        const { target, first, second, targetId } = world;
        const other = await photosOf([world.otherId]);

        const { result } = await world.apply();

        const after = await photosOf(world.listings);
        const placed = (photo: Photo | undefined, values: Partial<Photo> = {}) => ({
            ...photo,
            accommodationId: targetId,
            isFeatured: false,
            ...values,
            updatedAt: expect.any(Date)
        });
        const byId = <T extends { id?: string }>(rows: readonly T[]) =>
            [...rows].sort((a, b) => ((a.id ?? '') < (b.id ?? '') ? -1 : 1));
        // Every row is the one it was, with its file: nothing is copied nor deleted.
        expect(byId(after)).toEqual(
            byId([
                placed(target[0], { sortOrder: 0 }),
                placed(target[1], { sortOrder: 0, unitGroupId: world.groupOf(0) }),
                placed(first[0], { sortOrder: 1, isFeatured: true }),
                placed(first[1], { sortOrder: 0, unitGroupId: world.groupOf(1) }),
                placed(first[2], { sortOrder: 2 }),
                placed(first[3]),
                placed(second[0], { sortOrder: 3 }),
                placed(second[1], { sortOrder: 0, unitGroupId: world.groupOf(2) }),
                placed(second[2], { sortOrder: 4 }),
                placed(second[3])
            ])
        );
        expect(result).toMatchObject({ photos: 9 });
        // The cover of a listing out of the merge is still its cover.
        expect(await photosOf([world.otherId])).toEqual(other);
        expect(other.filter(({ isFeatured }) => isFeatured)).toHaveLength(1);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('archives what is over each cap, as the preview says, and deletes nothing', async () => {
        const world = await threeCovers();
        const { target, first, second, targetId } = world;
        const before = await photosOf(world.listings);
        const photoCaps = { gallery: 2, unitGroup: 1 };
        const { preview } = await new AccommodationConversionService({
            flags: flagsOn,
            readUnitLimit: async () => 10,
            readPhotoCaps: async () => photoCaps
        }).preview({ actor: world.admin, conversionId: world.conversionId });

        await world.apply({ steps: APPLY_CONVERSION_STEPS, photoCaps });

        const after = await photosOf(world.listings);
        expect(after.map(({ id }) => id).sort()).toEqual(before.map(({ id }) => id).sort());
        expect(after.every(({ accommodationId }) => accommodationId === targetId)).toBe(true);
        const archivedNow = after.filter(({ archivedAt }) => archivedAt?.getTime() === +NOW);
        // The cover is not counted: the gallery takes the old cover of the target and one more.
        expect(archivedNow.map(({ id }) => id).sort()).toEqual(
            [second[0], second[2]].map((photo) => photo?.id).sort()
        );
        expect(archivedNow.every(({ state }) => state === 'archived')).toBe(true);
        expect(preview.notices).toContainEqual({
            code: 'PHOTOS_ARCHIVED',
            count: archivedNow.length
        });
        expect(after.find(({ isFeatured }) => isFeatured)?.id).toBe(first[0]?.id);
        expect(after.find(({ id }) => id === target[0]?.id)?.state).toBe('visible');
    });

    it('a photo that was no cover can be the chosen one', async () => {
        const world = await threeCovers(2);
        await world.apply();
        const covers = (await photosOf(world.listings)).filter(({ isFeatured }) => isFeatured);
        expect(covers.map(({ id }) => id)).toEqual([world.first[2]?.id]);
    });
});

describe('photos sent to replace a cover, still without review', () => {
    /** The first photo of each listing after its cover becomes a proposal. */
    const propose = async (id: string) => {
        const row = (await photosOf([id])).find(({ sortOrder }) => sortOrder === 1);
        await getServiceTestDb()
            .update(accommodationMedia)
            .set({ isCoverProposal: true, moderationState: 'PENDING' })
            .where(eq(accommodationMedia.id, row?.id ?? ''));
        return row?.id ?? '';
    };

    it('become common photos that still wait for it, in the gallery or in a group', async () => {
        const proposals: string[] = [];
        const world = await arrange({
            kind: 'MERGE',
            origins: 2,
            prepare: async (ids) => {
                for (const id of ids.slice(1)) await morePhotos(id);
                for (const id of ids) proposals.push(await propose(id));
            },
            choose: (plan) => {
                const groupId = plan.groups[1]?.id;
                return {
                    ...plan,
                    photos: plan.photos.map((place) =>
                        place.photoId === proposals[1] && groupId
                            ? { destination: 'GROUP', photoId: place.photoId, groupId }
                            : place.photoId === proposals[2]
                              ? { destination: 'GENERAL', photoId: place.photoId }
                              : place
                    )
                };
            }
        });

        await world.apply();

        const after = await photosOf([world.targetId]);
        const moved = after.filter(({ id }) => proposals.includes(id));
        expect(moved).toHaveLength(3);
        for (const row of moved) {
            expect(row).toMatchObject({
                isCoverProposal: false,
                isFeatured: false,
                moderationState: 'PENDING'
            });
        }
        expect(after.filter(({ isFeatured }) => isFeatured)).toHaveLength(1);
    });
});

describe('a cover nobody approved', () => {
    const service = new AccommodationConversionService({
        flags: flagsOn,
        readUnitLimit: async () => 5,
        readPhotoCaps: async () => ({ gallery: 15, unitGroup: 5 })
    });
    const review = (id: string, moderationState: 'PENDING' | 'REJECTED') =>
        getServiceTestDb()
            .update(accommodationMedia)
            .set({ moderationState })
            .where(eq(accommodationMedia.id, id));
    const coverOf = async (id: string) =>
        (await photosOf([id])).find(({ isFeatured }) => isFeatured)?.id ?? '';

    it.each([
        'PENDING',
        'REJECTED'
    ] as const)('is refused in the preview when it is %s, and no plan is stored with it', async (state) => {
        const world = await arrange();
        const coverPhotoId = await coverOf(world.targetId);
        const plan = { ...((await world.read()).conversion.plan as object), coverPhotoId };
        await review(coverPhotoId, state);
        const refusal = {
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: 'CONVERSION_PLAN_INVALID',
            details: { problems: [{ reason: 'COVER_NOT_APPROVED', ids: [coverPhotoId] }] }
        };
        const input = { actor: world.admin, conversionId: world.conversionId };

        await expect(service.preview({ ...input, plan })).rejects.toMatchObject(refusal);
        await expect(service.savePlan({ ...input, input: { plan } })).rejects.toMatchObject(
            refusal
        );
    });

    it('is checked again when the conversion is applied, whatever the owner accepted', async () => {
        const world = await arrange();
        await review(await coverOf(world.targetId), 'REJECTED');
        // An acceptance of the listings as they are now: only the cover is wrong.
        const { conversion } = await world.read();
        const planHash = computeConversionPlanHash({
            plan: conversion.plan as ConversionPlan,
            source: await readConversionSource({ conversion, tx: getServiceTestDb() })
        });
        await getServiceTestDb()
            .update(accommodationConversions)
            .set({ planHash })
            .where(eq(accommodationConversions.id, world.conversionId));
        const before = await photosOf([world.targetId]);

        await expect(world.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_STALE
        });

        expect((await world.read()).conversion).toMatchObject({
            status: 'PREPARED',
            acceptedAt: null
        });
        expect(await photosOf([world.targetId])).toEqual(before);
    });

    it('does not stop a conversion without a cover: the listing ends with none', async () => {
        let pending = '';
        const world = await arrange({
            prepare: async ([id]) => {
                pending = await coverOf(id ?? '');
                await review(pending, 'PENDING');
            }
        });
        const { preview } = await service.preview({
            actor: world.admin,
            conversionId: world.conversionId
        });
        expect(preview.notices).toContainEqual({ code: 'NO_COVER' });

        await world.apply();

        const after = await photosOf([world.targetId]);
        expect(after.filter(({ isFeatured }) => isFeatured)).toEqual([]);
        expect(after.find(({ id }) => id === pending)).toMatchObject({
            state: 'visible',
            moderationState: 'PENDING'
        });
    });
});

describe('a conversion of one listing', () => {
    it('archives nothing for a cap: it brings no photos', async () => {
        const world = await arrange({
            prepare: async ([id]) => {
                await morePhotos(id ?? '');
            }
        });
        const before = await photosOf([world.targetId]);
        await world.apply({ photoCaps: { gallery: 1, unitGroup: 1 } });
        const states = (rows: Photo[]) => rows.map(({ id, state }) => `${id} ${state}`).sort();
        expect(states(await photosOf([world.targetId]))).toEqual(states(before));
    });
});
