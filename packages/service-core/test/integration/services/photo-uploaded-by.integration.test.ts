/**
 * HOS-4144 — the uploader of a listing photo, against a real PostgreSQL database.
 *
 * For the three kinds of listing: a photo and a cover are born with the actor's id,
 * a forged `uploadedById` in the payload is ignored, and no later edit (text, order,
 * promotion to cover by somebody else) changes who loaded it.
 */
import {
    accommodationMedia,
    type DrizzleClient,
    ExperienceModel,
    eq,
    experienceMedia,
    users,
    VenueModel,
    venueMedia
} from '@repo/db';
import { ModerationStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import {
    addExperienceFeaturedMedia,
    addExperienceMedia,
    reorderExperienceMedia,
    setFeaturedExperienceMedia,
    updateExperienceMedia
} from '../../../src/services/experience/experience.media';
import {
    addVenueFeaturedMedia,
    addVenueMedia,
    reorderVenueMedia,
    setFeaturedVenueMedia,
    updateVenueMedia
} from '../../../src/services/venue/venue.media';
import type { Actor, ServiceContext } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    seedAccommodation,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers';

type Photo = { readonly url: string; readonly moderationState?: ModerationStatusEnum };
type Result = { readonly error?: unknown; readonly data?: { media?: unknown } };

/** The media operations of one kind of listing, already bound to one listing. */
interface Ops {
    readonly add: (actor: Actor, media: Photo) => Promise<Result>;
    readonly addCover: (actor: Actor, media: Photo) => Promise<Result>;
    readonly edit: (actor: Actor, mediaId: string) => Promise<{ readonly error?: unknown }>;
    readonly reorder: (actor: Actor, ids: string[]) => Promise<{ readonly error?: unknown }>;
    readonly promote: (actor: Actor, mediaId: string) => Promise<{ readonly error?: unknown }>;
    readonly uploaderOf: (mediaId: string) => Promise<string | null | undefined>;
}

const staff = (id: string): Actor => ({
    id,
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.VENUE_EDIT_ALL,
        PermissionEnum.EXPERIENCE_EDIT_ALL
    ]
});

async function seedUser(tx: DrizzleClient): Promise<string> {
    const id = crypto.randomUUID();
    await tx.insert(users).values({
        id,
        email: `uploader-${id.slice(0, 8)}@example.com`,
        displayName: 'Uploader',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    return id;
}

const KINDS: Record<string, (tx: DrizzleClient, ctx: ServiceContext) => Promise<Ops>> = {
    accommodation: async (tx, ctx) => {
        const { accommodationId } = await seedAccommodation(tx);
        const service = new AccommodationService({ logger: createLoggerMock() });
        return {
            add: (a, media) => service.addMedia(a, { accommodationId, media }, ctx),
            addCover: (a, media) => service.addFeaturedMedia(a, { accommodationId, media }, ctx),
            edit: (a, mediaId) =>
                service.updateMedia(a, { accommodationId, mediaId, alt: 'Edited' }, ctx),
            reorder: (a, orderedIds) =>
                service.reorderMedia(a, { accommodationId, orderedIds }, ctx),
            promote: (a, mediaId) => service.setFeaturedMedia(a, { accommodationId, mediaId }, ctx),
            uploaderOf: async (id) =>
                (await tx.select().from(accommodationMedia).where(eq(accommodationMedia.id, id)))[0]
                    ?.uploadedById
        };
    },
    venue: async (tx, ctx) => {
        const { venueId } = await seedVenue(tx);
        const model = new VenueModel();
        return {
            add: (a, media) => addVenueMedia(model, a, { venueId, media }, ctx),
            addCover: (a, media) => addVenueFeaturedMedia(model, a, { venueId, media }, ctx),
            edit: (a, mediaId) =>
                updateVenueMedia(model, a, { venueId, mediaId, alt: 'Edited' }, ctx),
            reorder: (a, orderedIds) => reorderVenueMedia(model, a, { venueId, orderedIds }, ctx),
            promote: (a, mediaId) => setFeaturedVenueMedia(model, a, { venueId, mediaId }, ctx),
            uploaderOf: async (id) =>
                (await tx.select().from(venueMedia).where(eq(venueMedia.id, id)))[0]?.uploadedById
        };
    },
    experience: async (tx, ctx) => {
        const { experienceId } = await seedExperience(tx);
        const model = new ExperienceModel();
        return {
            add: (a, media) => addExperienceMedia(model, a, { experienceId, media }, ctx),
            addCover: (a, media) =>
                addExperienceFeaturedMedia(model, a, { experienceId, media }, ctx),
            edit: (a, mediaId) =>
                updateExperienceMedia(model, a, { experienceId, mediaId, alt: 'Edited' }, ctx),
            reorder: (a, orderedIds) =>
                reorderExperienceMedia(model, a, { experienceId, orderedIds }, ctx),
            promote: (a, mediaId) =>
                setFeaturedExperienceMedia(model, a, { experienceId, mediaId }, ctx),
            uploaderOf: async (id) =>
                (await tx.select().from(experienceMedia).where(eq(experienceMedia.id, id)))[0]
                    ?.uploadedById
        };
    }
};

/** Returns the id of the created photo, failing loudly when the operation refused. */
function createdId(result: Result): string {
    expect(result.error).toBeUndefined();
    return (result.data?.media as { id: string }).id;
}

afterAll(async () => {
    await closeServiceTestPool();
});

describe.each(Object.keys(KINDS))('uploader of a %s photo (HOS-4144)', (kind) => {
    it.each([
        ModerationStatusEnum.PENDING,
        ModerationStatusEnum.REJECTED
    ])('keeps the published cover when a %s gallery photo is promoted', async (moderationState) => {
        await withServiceTestTransaction(async (tx) => {
            const ops = await (KINDS[kind] as (typeof KINDS)[string])(tx, { tx });
            const actor = staff(await seedUser(tx));
            const cover = createdId(
                await ops.addCover(actor, {
                    url: 'https://example.com/cover.jpg',
                    moderationState: ModerationStatusEnum.APPROVED
                })
            );
            const gallery = await ops.add(actor, {
                url: 'https://example.com/gallery.jpg',
                moderationState
            });
            const target = createdId(gallery);
            expect(gallery.data?.media).toMatchObject({ isFeatured: false, moderationState });

            const result = await ops.promote(actor, target);
            const table =
                kind === 'accommodation'
                    ? accommodationMedia
                    : kind === 'venue'
                      ? venueMedia
                      : experienceMedia;
            const read = async (id: string) =>
                (
                    await tx
                        .select({ isFeatured: table.isFeatured })
                        .from(table)
                        .where(eq(table.id, id))
                )[0];
            expect(await read(cover)).toEqual({ isFeatured: true });
            expect(await read(target)).toEqual({ isFeatured: false });
            expect(result.error).toMatchObject({ code: 'VALIDATION_ERROR' });
        });
    });

    it('reorders visible photos with or without a cover proposal id', async () => {
        await withServiceTestTransaction(async (tx) => {
            const ops = await (KINDS[kind] as (typeof KINDS)[string])(tx, { tx });
            const actor = staff(await seedUser(tx));
            const first = createdId(await ops.add(actor, { url: 'https://example.com/1.jpg' }));
            const second = createdId(await ops.add(actor, { url: 'https://example.com/2.jpg' }));
            const upload = await ops.addCover(actor, {
                url: 'https://example.com/p.jpg',
                moderationState: ModerationStatusEnum.PENDING
            });
            const proposal = createdId(upload);
            expect(upload.data?.media).toMatchObject({ isCoverProposal: true, isFeatured: false });
            expect((await ops.reorder(actor, [second, first])).error).toBeUndefined();
            expect((await ops.reorder(actor, [proposal, first, second])).error).toBeUndefined();
        });
    });
    it('is the actor, for a gallery photo and for a cover, whatever the payload says', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const ops = await (KINDS[kind] as (typeof KINDS)[string])(tx, { tx });
            const uploader = staff(await seedUser(tx));
            const forged = await seedUser(tx);
            const photo = (n: string) => ({
                url: `https://example.com/${n}.jpg`,
                uploadedById: forged
            });

            // Act
            const gallery = createdId(await ops.add(uploader, photo('gallery')));
            const cover = createdId(await ops.addCover(uploader, photo('cover')));

            // Assert
            expect(await ops.uploaderOf(gallery)).toBe(uploader.id);
            expect(await ops.uploaderOf(cover)).toBe(uploader.id);
        });
    });

    it('stays the same when somebody else edits, reorders or promotes the photo', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const ops = await (KINDS[kind] as (typeof KINDS)[string])(tx, { tx });
            const uploader = staff(await seedUser(tx));
            const editor = staff(await seedUser(tx));
            const first = createdId(await ops.add(uploader, { url: 'https://example.com/1.jpg' }));
            const second = createdId(await ops.add(uploader, { url: 'https://example.com/2.jpg' }));

            // Act
            const results = [
                await ops.edit(editor, first),
                await ops.reorder(editor, [second, first]),
                await ops.promote(editor, second)
            ];

            // Assert
            expect(results.map((r) => r.error)).toEqual([undefined, undefined, undefined]);
            expect(await ops.uploaderOf(first)).toBe(uploader.id);
            expect(await ops.uploaderOf(second)).toBe(uploader.id);
        });
    });
});
