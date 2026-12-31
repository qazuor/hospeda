/**
 * HOS-4146: the queue of photos that wait for approval, against PostgreSQL.
 *
 * Each test empties the three photo tables inside its own transaction, which always
 * rolls back, so the total it asserts is the exact one.
 */
import type { Accommodation, Experience, Venue } from '@repo/schemas';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { TABLES } from '../../src/models/listing/listing-moderation.model.ts';
import { listPendingListingPhotos } from '../../src/models/listing/listing-photo-moderation.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { accommodationMedia } from '../../src/schemas/accommodation/accommodation_media.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experienceMedia } from '../../src/schemas/experience/experience_media.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueMedia } from '../../src/schemas/venue/venue_media.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const ALL = [VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE, VerticalEnum.EXPERIENCE] as const;
type Kind = (typeof ALL)[number];

afterAll(async () => closeTestPool());

/** Owner, uploader and one listing of each kind, with every photo table empty. */
async function arrange(tx: DrizzleClient) {
    for (const table of [accommodationMedia, venueMedia, experienceMedia]) await tx.delete(table);
    const owner = testData.user({ displayName: 'The Owner' });
    const uploader = testData.user({ displayName: 'The Uploader' });
    const destination = testData.destination();
    await tx.insert(users).values([owner, uploader]);
    await tx.insert(destinations).values(destination);
    const base = (vertical: Kind) => ({
        name: `Listing ${vertical}`,
        slug: `photo-queue-${crypto.randomUUID()}`,
        summary: 'Summary',
        description: 'Description',
        ownerId: owner.id,
        destinationId: destination.id,
        publicationStatus: PublicationStatusEnum.DRAFT
    });
    const listings = {
        accommodation: await new AccommodationModel().create(
            { ...base(VerticalEnum.ACCOMMODATION), type: 'CABIN' } as Partial<Accommodation>,
            tx
        ),
        venue: await new VenueModel().create(
            {
                ...base(VerticalEnum.VENUE),
                type: 'RESTAURANT',
                businessLines: ['food']
            } as Partial<Venue>,
            tx
        ),
        experience: await new ExperienceModel().create(
            { ...base(VerticalEnum.EXPERIENCE), type: 'EXCURSION' } as Partial<Experience>,
            tx
        )
    };
    let sortOrder = 0;
    const addPhoto = async (
        kind: Kind,
        minute: number,
        overrides: Partial<typeof venueMedia.$inferInsert> = {}
    ): Promise<string> => {
        const id = crypto.randomUUID();
        const row = {
            id,
            url: `https://example.com/${id}.jpg`,
            moderationState: 'PENDING' as const,
            state: 'visible' as const,
            isFeatured: false,
            sortOrder: sortOrder++,
            createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
            ...overrides
        };
        if (kind === VerticalEnum.ACCOMMODATION)
            await tx
                .insert(accommodationMedia)
                .values({ ...row, accommodationId: listings.accommodation.id });
        else if (kind === VerticalEnum.VENUE)
            await tx.insert(venueMedia).values({ ...row, venueId: listings.venue.id });
        else
            await tx
                .insert(experienceMedia)
                .values({ ...row, experienceId: listings.experience.id });
        return id;
    };
    return { owner, uploader, listings, addPhoto };
}

describe('listPendingListingPhotos (HOS-4146)', () => {
    it('answers one queue across the three kinds, oldest first, with every field', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: inserted out of order, and interleaved between kinds.
            const { owner, uploader, listings, addPhoto } = await arrange(tx);
            const third = await addPhoto(VerticalEnum.ACCOMMODATION, 3);
            const first = await addPhoto(VerticalEnum.EXPERIENCE, 1, {
                uploadedById: uploader.id,
                caption: 'A caption',
                alt: 'An alt'
            });
            const second = await addPhoto(VerticalEnum.VENUE, 2);

            // Act
            const result = await listPendingListingPhotos({
                client: tx,
                verticals: ALL,
                page: 1,
                pageSize: 20
            });

            // Assert
            expect(result.total).toBe(3);
            expect(result.items.map((item) => item.id)).toEqual([first, second, third]);
            expect(result.items[0]).toEqual({
                id: first,
                vertical: 'experience',
                isCoverProposal: false,
                url: `https://example.com/${first}.jpg`,
                caption: 'A caption',
                alt: 'An alt',
                createdAt: new Date(Date.UTC(2026, 0, 1, 0, 1)),
                uploadedBy: { id: uploader.id, displayName: 'The Uploader' },
                listing: {
                    id: listings.experience.id,
                    name: 'Listing experience',
                    slug: listings.experience.slug
                },
                owner: { id: owner.id, displayName: 'The Owner' }
            });
            expect(result.items[1]?.uploadedBy).toBeNull();
        });
    });

    it('pages photos of the same instant without repeating or losing one', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { addPhoto } = await arrange(tx);
            const ids: string[] = [];
            for (const kind of [...ALL, ...ALL, VerticalEnum.VENUE] as const)
                ids.push(await addPhoto(kind, 5));
            const execute = vi.spyOn(tx, 'execute');

            // Act
            const pages = [];
            for (const page of [1, 2, 3, 4])
                pages.push(
                    await listPendingListingPhotos({
                        client: tx,
                        verticals: ALL,
                        page,
                        pageSize: 3
                    })
                );

            // Assert
            expect(pages.map((page) => page.items.length)).toEqual([3, 3, 1, 0]);
            expect(pages.map((page) => page.total)).toEqual([7, 7, 7, 7]);
            expect(pages.flatMap((page) => page.items.map((item) => item.id))).toEqual(
                [...ids].sort()
            );
            // Two queries a page, whatever the number of photos.
            expect(execute).toHaveBeenCalledTimes(8);
        });
    });

    it.each(ALL)('leaves out every %s photo that does not wait for a decision', async (kind) => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { addPhoto } = await arrange(tx);
            const waiting = await addPhoto(kind, 1);
            await addPhoto(kind, 2, { moderationState: 'APPROVED' });
            await addPhoto(kind, 3, { moderationState: 'REJECTED' });
            await addPhoto(kind, 4, { deletedAt: new Date() });
            await addPhoto(kind, 5, { state: 'archived', archivedAt: new Date() });
            await addPhoto(kind, 6, { remoteDeletionPendingAt: new Date() });

            // Act
            const result = await listPendingListingPhotos({
                client: tx,
                verticals: ALL,
                page: 1,
                pageSize: 20
            });

            // Assert
            expect(result.items.map((item) => item.id)).toEqual([waiting]);
            expect(result.total).toBe(1);
        });
    });

    it.each(ALL)('leaves out the photos of a deleted or purged %s', async (kind) => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { addPhoto, listings } = await arrange(tx);
            await addPhoto(kind, 1);
            const table = sql.identifier(TABLES[kind]);
            const id = listings[kind].id;
            const read = () =>
                listPendingListingPhotos({ client: tx, verticals: ALL, page: 1, pageSize: 20 });
            expect((await read()).total).toBe(1);

            // Act
            await tx.execute(
                sql`UPDATE ${table} SET publication_status = 'PURGED' WHERE id = ${id}::uuid`
            );
            const purged = await read();
            await tx.execute(
                sql`UPDATE ${table} SET publication_status = 'DRAFT', deleted_at = now() WHERE id = ${id}::uuid`
            );
            const deleted = await read();

            // Assert
            expect(purged).toEqual({ items: [], total: 0 });
            expect(deleted).toEqual({ items: [], total: 0 });
        });
    });

    it('answers only the requested kind, and nothing when none is requested', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { addPhoto } = await arrange(tx);
            await addPhoto(VerticalEnum.ACCOMMODATION, 1);
            const venuePhoto = await addPhoto(VerticalEnum.VENUE, 2);

            // Act
            const input = { client: tx, page: 1, pageSize: 20 };
            const venuesOnly = await listPendingListingPhotos({
                ...input,
                verticals: [VerticalEnum.VENUE]
            });
            const none = await listPendingListingPhotos({ ...input, verticals: [] });

            // Assert
            expect(venuesOnly.items.map((item) => item.id)).toEqual([venuePhoto]);
            expect(venuesOnly.total).toBe(1);
            expect(none).toEqual({ items: [], total: 0 });
        });
    });
});
