import {
    accommodationMedia,
    accommodationVideoAssets,
    experienceVideoAssets,
    getDb,
    inArray,
    venueVideoAssets
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { z } from 'zod';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([PermissionEnum.LISTING_MODERATE]);
const page = z.object({
    items: z.array(
        z.object({ id: z.string(), createdAt: z.string(), isCoverProposal: z.boolean().optional() })
    ),
    pagination: z.object({ total: z.number() })
});

it('returns media counts and oldest dates matching the linked lists, without writing', async () => {
    const db = getDb();
    const { id: ownerId } = await createOwner();
    const destinationId = await createVerticalDestination();
    const common = { ownerId, destinationId, status: PublicationStatusEnum.DRAFT, complete: false };
    const accommodationId = await createListing(common);
    const venueId = await createVerticalListing({ ...common, vertical: VerticalEnum.VENUE });
    const experienceId = await createVerticalListing({
        ...common,
        vertical: VerticalEnum.EXPERIENCE
    });
    const oldest = new Date('2001-01-01T00:00:00.000Z');
    const newer = new Date('2001-01-02T00:00:00.000Z');
    const photo = { accommodationId, moderationState: 'PENDING', state: 'visible' } as const;
    const [proposal, regular, excluded] = await db
        .insert(accommodationMedia)
        .values([
            {
                ...photo,
                sortOrder: 0,
                url: 'https://example.test/proposal.jpg',
                isCoverProposal: true,
                createdAt: oldest
            },
            { ...photo, sortOrder: 1, url: 'https://example.test/regular.jpg', createdAt: newer },
            {
                ...photo,
                sortOrder: 2,
                url: 'https://example.test/deleted.jpg',
                deletedAt: newer,
                createdAt: new Date(0)
            }
        ])
        .returning();
    if (!proposal || !regular || !excluded) throw new Error('Missing photo fixtures');

    const pending = {
        processingState: 'READY',
        moderationState: 'PENDING',
        bytes: 10,
        durationMs: 30_000,
        width: 1280,
        height: 720
    } as const;
    const [accommodationVideo] = await db
        .insert(accommodationVideoAssets)
        .values({
            ...pending,
            accommodationId,
            createdAt: newer,
            providerPublicId: `test/${crypto.randomUUID()}`
        })
        .returning();
    const [venueVideo] = await db
        .insert(venueVideoAssets)
        .values({
            ...pending,
            listingId: venueId,
            createdAt: oldest,
            providerPublicId: `test/${crypto.randomUUID()}`
        })
        .returning();
    const [experienceVideo] = await db
        .insert(experienceVideoAssets)
        .values({
            ...pending,
            listingId: experienceId,
            createdAt: newer,
            providerPublicId: `test/${crypto.randomUUID()}`
        })
        .returning();
    if (!accommodationVideo || !venueVideo || !experienceVideo)
        throw new Error('Missing video fixtures');

    const photos = () =>
        db
            .select()
            .from(accommodationMedia)
            .where(inArray(accommodationMedia.id, [proposal.id, regular.id, excluded.id]))
            .orderBy(accommodationMedia.id);
    const videoSnapshots = () =>
        Promise.all([
            db
                .select()
                .from(accommodationVideoAssets)
                .where(inArray(accommodationVideoAssets.id, [accommodationVideo.id])),
            db
                .select()
                .from(venueVideoAssets)
                .where(inArray(venueVideoAssets.id, [venueVideo.id])),
            db
                .select()
                .from(experienceVideoAssets)
                .where(inArray(experienceVideoAssets.id, [experienceVideo.id]))
        ]);
    const before = await Promise.all([photos(), videoSnapshots()]);
    const queues = await api.read();
    expect(await Promise.all([photos(), videoSnapshots()])).toEqual(before);

    const photoList = page.parse(await api.get('listing-photos/review'));
    expect(photoList.items).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ id: proposal.id, isCoverProposal: true }),
            expect.objectContaining({ id: regular.id, isCoverProposal: false })
        ])
    );
    expect(photoList.items.map(({ id }) => id)).not.toContain(excluded.id);
    expect(queues.find(({ key }) => key === 'photos')).toEqual({
        key: 'photos',
        status: 'ok',
        count: photoList.pagination.total,
        oldestAt: oldest.toISOString()
    });

    const videoLists = await Promise.all(
        ['accommodations', 'venues', 'experiences'].map(async (segment) =>
            page.parse(await api.get(`${segment}/videos/review`))
        )
    );
    expect(videoLists.flatMap(({ items }) => items.map(({ id }) => id))).toEqual(
        expect.arrayContaining([accommodationVideo.id, venueVideo.id, experienceVideo.id])
    );
    expect(queues.find(({ key }) => key === 'videos')).toEqual({
        key: 'videos',
        status: 'ok',
        count: videoLists.reduce((total, list) => total + list.pagination.total, 0),
        oldestAt: oldest.toISOString()
    });
});

it('omits both media queues without LISTING_MODERATE', async () => {
    const keys = (await api.read([])).map(({ key }) => key);
    expect(keys).not.toContain('photos');
    expect(keys).not.toContain('videos');
});
