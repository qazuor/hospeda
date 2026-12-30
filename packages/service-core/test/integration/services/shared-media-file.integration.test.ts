/**
 * A stored photo is deleted with its LAST use, against a REAL PostgreSQL and a fake
 * photo provider: photo removal in the five galleries, hard delete of a listing, and
 * two removals at the same time.
 */
import {
    accommodationMedia,
    type DrizzleClient,
    destinations,
    EventModel,
    ExperienceModel,
    eq,
    eventMedia,
    experienceMedia,
    PostModel,
    postMedia,
    users,
    VenueModel,
    venueMedia,
    venues
} from '@repo/db';
import { resolveEnvironment } from '@repo/media/server';
import { InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { removeEventMedia } from '../../../src/services/event/event.media';
import { removeExperienceMedia } from '../../../src/services/experience/experience.media';
import { removePostMedia } from '../../../src/services/post/post.media';
import { UserService } from '../../../src/services/user/user.service';
import { removeVenueMedia } from '../../../src/services/venue/venue.media';
import type { Actor, ServiceContext } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    seedAccommodation,
    seedEvent,
    seedExperience,
    seedPost,
    seedVenue,
    withServiceTestTransaction
} from './helpers';

type Gallery = 'accommodation' | 'venue' | 'experience' | 'event' | 'post';

const actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: Object.values(PermissionEnum)
} as unknown as Actor;

let provider: InMemoryImageProvider;

beforeEach(() => {
    provider = new InMemoryImageProvider();
});
afterAll(async () => closeServiceTestPool());

async function upload(folder = `hospeda/test/shared/${crypto.randomUUID()}`) {
    return provider.upload({ file: Buffer.from('x'), folder, publicId: 'gallery/a' });
}

type Photo = Awaited<ReturnType<typeof upload>>;

/** Seeds one entity of the gallery and returns how to add and remove its photos. */
async function openGallery(gallery: Gallery, tx: DrizzleClient) {
    const ctx: ServiceContext = { tx };
    const values = (photo: Photo, sortOrder: number) => ({
        url: photo.url,
        publicId: photo.publicId,
        sortOrder
    });
    const idOf = (rows: readonly { id: string }[]) => rows[0]?.id as string;
    await tx.insert(users).values({
        id: actor.id,
        email: `shared-media-${crypto.randomUUID()}@example.com`,
        displayName: 'Shared media actor',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    switch (gallery) {
        case 'accommodation': {
            const { accommodationId } = await seedAccommodation(tx);
            const service = new AccommodationService(
                { logger: createLoggerMock() },
                undefined,
                provider
            );
            return {
                add: async (photo: Photo, order: number) =>
                    idOf(
                        await tx
                            .insert(accommodationMedia)
                            .values({ accommodationId, ...values(photo, order) })
                            .returning({ id: accommodationMedia.id })
                    ),
                remove: (mediaId: string) =>
                    service.removeMedia(actor, { accommodationId, mediaId }, ctx)
            };
        }
        case 'venue': {
            const { venueId } = await seedVenue(tx);
            return {
                add: async (photo: Photo, order: number) =>
                    idOf(
                        await tx
                            .insert(venueMedia)
                            .values({ venueId, ...values(photo, order) })
                            .returning({ id: venueMedia.id })
                    ),
                remove: (mediaId: string) =>
                    removeVenueMedia(new VenueModel(), actor, { venueId, mediaId }, provider, ctx)
            };
        }
        case 'experience': {
            const { experienceId } = await seedExperience(tx);
            return {
                add: async (photo: Photo, order: number) =>
                    idOf(
                        await tx
                            .insert(experienceMedia)
                            .values({ experienceId, ...values(photo, order) })
                            .returning({ id: experienceMedia.id })
                    ),
                remove: (mediaId: string) =>
                    removeExperienceMedia(
                        new ExperienceModel(),
                        actor,
                        { experienceId, mediaId },
                        provider,
                        ctx
                    )
            };
        }
        case 'event': {
            const { eventId } = await seedEvent(tx);
            return {
                add: async (photo: Photo, order: number) =>
                    idOf(
                        await tx
                            .insert(eventMedia)
                            .values({ eventId, ...values(photo, order) })
                            .returning({ id: eventMedia.id })
                    ),
                remove: (mediaId: string) =>
                    removeEventMedia(new EventModel(), actor, { eventId, mediaId }, provider, ctx)
            };
        }
        case 'post': {
            const { postId } = await seedPost(tx);
            return {
                add: async (photo: Photo, order: number) =>
                    idOf(
                        await tx
                            .insert(postMedia)
                            .values({ postId, ...values(photo, order) })
                            .returning({ id: postMedia.id })
                    ),
                remove: (mediaId: string) =>
                    removePostMedia(new PostModel(), actor, { postId, mediaId }, provider, ctx)
            };
        }
    }
}

describe.each<Gallery>([
    'accommodation',
    'venue',
    'experience',
    'event',
    'post'
])('removing a photo of the %s gallery', (gallery) => {
    it('keeps a file a second row shows and deletes it with that row', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { add, remove } = await openGallery(gallery, tx);
            const photo = await upload();
            const first = await add(photo, 0);
            const second = await add(photo, 1);

            expect((await remove(first)).error).toBeUndefined();
            expect(provider.get(photo.publicId)).toBeDefined();

            expect((await remove(second)).error).toBeUndefined();
            expect(provider.get(photo.publicId)).toBeUndefined();
        });
    });
});

describe('other uses of the file', () => {
    it('keeps a file a destination shows by URL only', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { add, remove } = await openGallery('venue', tx);
            const photo = await upload();
            const row = await add(photo, 0);
            await tx.update(destinations).set({
                media: {
                    featuredImage: { url: photo.url, moderationState: 'APPROVED' }
                } as never
            });

            expect((await remove(row)).error).toBeUndefined();
            expect(provider.get(photo.publicId)).toBeDefined();
        });
    });

    it('leaves the row in place when the storage fails, as before', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { add, remove } = await openGallery('venue', tx);
            const row = await add(await upload(), 0);
            provider.delete = async () => {
                throw new Error('storage down');
            };

            expect((await remove(row)).error?.code).toBe('INTERNAL_ERROR');
            const [after] = await tx.select().from(venueMedia).where(eq(venueMedia.id, row));
            expect(after?.deletedAt).toBeNull();
        });
    });
});

describe('hard delete of an accommodation', () => {
    it.each([
        ['keeps its folder while another listing shows a file of it', true],
        ['deletes its folder when nothing else shows it', false]
    ])('%s', async (_name, shared) => {
        await withServiceTestTransaction(async (tx) => {
            const { accommodationId } = await seedAccommodation(tx);
            const photo = await upload(
                `hospeda/${resolveEnvironment()}/accommodations/${accommodationId}`
            );
            const values = { url: photo.url, publicId: photo.publicId, sortOrder: 0 };
            await tx.insert(accommodationMedia).values({ accommodationId, ...values });
            if (shared) {
                const { venueId } = await seedVenue(tx);
                await tx.insert(venueMedia).values({ venueId, ...values });
            }
            const service = new AccommodationService(
                { logger: createLoggerMock() },
                undefined,
                provider
            );

            const result = await service.hardDelete(actor, accommodationId, { tx });

            expect(result.error).toBeUndefined();
            expect(provider.get(photo.publicId) !== undefined).toBe(shared);
        });
    });
});

describe('hard delete of a user', () => {
    it.each([
        ['keeps an avatar file a listing also shows', true],
        ['deletes an avatar file nothing else shows', false]
    ])('%s', async (_name, shared) => {
        await withServiceTestTransaction(async (tx) => {
            const avatar = await upload();
            const [user] = await tx
                .insert(users)
                .values({
                    email: `shared-media-${crypto.randomUUID()}@example.com`,
                    displayName: 'Avatar owner',
                    emailVerified: true,
                    lifecycleState: 'ACTIVE',
                    image: avatar.url,
                    imagePublicId: avatar.publicId
                } as typeof users.$inferInsert)
                .returning({ id: users.id });
            if (shared) {
                const { venueId } = await seedVenue(tx);
                await tx
                    .insert(venueMedia)
                    .values({ venueId, url: avatar.url, publicId: avatar.publicId, sortOrder: 0 });
            }
            const service = new UserService({ logger: createLoggerMock() }, undefined, provider);

            const result = await service.hardDelete(actor, user?.id as string, { tx });

            expect(result.data?.count).toBe(1);
            expect(provider.get(avatar.publicId) !== undefined).toBe(shared);
        });
    });
});

describe('two removals at the same time', () => {
    it('never leaves a live row without its file when one of them rolls back', async () => {
        const db = getServiceTestDb();
        const seeded = await db.transaction(async (raw) => {
            const tx = raw as unknown as DrizzleClient;
            const ids = await seedVenue(tx);
            await tx.insert(users).values({
                id: actor.id,
                email: `shared-media-${crypto.randomUUID()}@example.com`,
                displayName: 'Shared media actor',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);
            return ids;
        });
        const { venueId } = seeded;
        try {
            const photo = await upload();
            const rows = await db
                .insert(venueMedia)
                .values(
                    [0, 1].map((sortOrder) => ({
                        venueId,
                        url: photo.url,
                        publicId: photo.publicId,
                        sortOrder
                    }))
                )
                .returning({ id: venueMedia.id });
            const remove = (mediaId: string | undefined, ctx?: ServiceContext) =>
                removeVenueMedia(
                    new VenueModel(),
                    actor,
                    { venueId, mediaId: mediaId as string },
                    provider,
                    ctx
                );

            // The first removal is done but not committed when the second one checks the file.
            let second: Promise<Awaited<ReturnType<typeof remove>>> | undefined;
            await expect(
                db.transaction(async (tx) => {
                    const first = await remove(rows[0]?.id, {
                        tx: tx as unknown as DrizzleClient
                    });
                    expect(first.error).toBeUndefined();
                    second = remove(rows[1]?.id);
                    // Its own write may wait on this transaction; its check does not.
                    await new Promise<void>((resolve) => setTimeout(resolve, 500));
                    throw new Error('rolled back');
                })
            ).rejects.toThrow('rolled back');
            expect((await second)?.error).toBeUndefined();

            const live = await db.select().from(venueMedia).where(eq(venueMedia.venueId, venueId));
            expect(live.filter(({ deletedAt }) => deletedAt === null)).toHaveLength(1);
            expect(provider.get(photo.publicId)).toBeDefined();
        } finally {
            await db.delete(venues).where(eq(venues.id, venueId));
            await db.delete(destinations).where(eq(destinations.id, seeded.destinationId));
            await db.delete(users).where(eq(users.id, seeded.ownerId));
            await db.delete(users).where(eq(users.id, actor.id));
        }
    });
});
