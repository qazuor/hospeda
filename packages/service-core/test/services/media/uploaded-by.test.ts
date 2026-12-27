/**
 * HOS-4144 — every photo birth stores WHO loaded it, taken from the server's actor.
 *
 * The media models are replaced by recorders, so each case asserts the exact row
 * the write path hands to the database. The PostgreSQL side (the foreign key and
 * the edits that must not touch the column) is in
 * `test/integration/services/photo-uploaded-by.integration.test.ts`.
 */
import type { AccommodationMediaModel, DrizzleClient } from '@repo/db';
import type { Media } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { syncAccommodationMedia } from '../../../src/services/accommodation/accommodation.media-sync';
import { buildOwnedMediaFeaturedPort } from '../../../src/services/media/owned-media-featured-port';

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const FORGED_ID = '99999999-9999-4999-8999-999999999999';
const tx = {} as DrizzleClient;

describe('photo uploader (HOS-4144)', () => {
    it.each([
        'accommodationId',
        'venueId',
        'experienceId'
    ])('stores the actor on a cover born through %s and ignores the payload', async (ownerKey) => {
        // Arrange
        const create = vi.fn(async (_row: unknown) => ({ id: 'photo-1' }));
        const port = buildOwnedMediaFeaturedPort<{ id: string }>({
            mediaModel: { create, findAll: vi.fn(), update: vi.fn(), softDelete: vi.fn() },
            ownerKey,
            ownerId: 'listing-1',
            media: { url: 'https://cdn.example.com/a.jpg', uploadedById: FORGED_ID },
            findFeatured: async () => null,
            deletedById: ACTOR_ID
        });

        // Act
        await port.createFeatured({ sortOrder: 3 }, tx);

        // Assert
        expect(create.mock.calls[0]?.[0]).toMatchObject({
            [ownerKey]: 'listing-1',
            isFeatured: true,
            uploadedById: ACTOR_ID
        });
    });

    it('stores the actor on every photo that arrives with a new accommodation', async () => {
        // Arrange: the importer and the plain creation both end here.
        const create = vi.fn(async (_row: unknown) => ({}));
        const mediaModel = { create, hardDelete: vi.fn() } as unknown as AccommodationMediaModel;
        const photo = (name: string) => ({
            url: `https://cdn.example.com/${name}.jpg`,
            uploadedById: FORGED_ID
        });

        // Act
        await syncAccommodationMedia({
            accommodationId: 'acc-1',
            media: {
                featuredImage: photo('cover'),
                gallery: [photo('gallery')],
                archivedGallery: [photo('archived')]
            } as unknown as Media,
            mediaModel,
            uploadedById: ACTOR_ID,
            tx
        });

        // Assert
        const uploaders = create.mock.calls.map(
            ([row]) => (row as { uploadedById?: string }).uploadedById
        );
        expect(uploaders).toEqual([ACTOR_ID, ACTOR_ID, ACTOR_ID]);
    });
});
