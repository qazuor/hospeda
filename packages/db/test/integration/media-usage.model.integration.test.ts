/**
 * `mediaUsageModel` against a real PostgreSQL: what keeps a stored photo in use.
 */
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { mediaUsageModel } from '../../src/models/media/media-usage.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venues } from '../../src/schemas/venue/venue.dbschema.ts';
import { venueMedia } from '../../src/schemas/venue/venue_media.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const FOLDER = 'hospeda/test/venues/11111111-1111-4111-8111-111111111111/';
const FILE = `${FOLDER}gallery/abc`;
const urlOf = (publicId: string) =>
    `https://res.cloudinary.com/demo/image/upload/w_400,c_fill/v12/${publicId}.jpg`;

async function seedVenue(tx: DrizzleClient) {
    const owner = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values(owner);
    await tx.insert(destinations).values(destination);
    const [venue] = await tx
        .insert(venues)
        .values({
            slug: `media-usage-${crypto.randomUUID()}`,
            name: 'Media usage',
            summary: 'summary',
            description: 'description',
            type: 'RESTAURANT',
            businessLines: ['food'],
            ownerId: owner.id,
            destinationId: destination.id,
            publicationStatus: 'DRAFT',
            inactiveSince: new Date(),
            deadlinesVersion: 1
        } as typeof venues.$inferInsert)
        .returning({ id: venues.id });
    return { ownerId: owner.id, destinationId: destination.id, venueId: venue?.id as string };
}

async function addPhoto(
    tx: DrizzleClient,
    venueId: string,
    values: Partial<typeof venueMedia.$inferInsert> = {}
) {
    const [row] = await tx
        .insert(venueMedia)
        .values({ venueId, url: urlOf(FILE), publicId: FILE, sortOrder: 0, ...values })
        .returning({ id: venueMedia.id });
    return row?.id as string;
}

describe('mediaUsageModel.isFileInUse', () => {
    it('answers no when nothing references the file', async () => {
        await withTestTransaction(async (tx) => {
            await seedVenue(tx);
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(false);
        });
    });

    it('ignores the row being removed and still sees a second one', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            const first = await addPhoto(tx, venueId);
            const alone = { publicId: FILE, excludeRowId: first, tx };
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(true);
            expect(await mediaUsageModel.isFileInUse(alone)).toBe(false);
            await addPhoto(tx, venueId, { sortOrder: 1 });
            expect(await mediaUsageModel.isFileInUse(alone)).toBe(true);
        });
    });

    it('sees a photo row that only has the URL', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await addPhoto(tx, venueId, { publicId: null });
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(true);
        });
    });

    it('does not confuse a file with one whose id only starts the same', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await addPhoto(tx, venueId, { publicId: null, url: urlOf(`${FILE}d`) });
            await addPhoto(tx, venueId, { publicId: null, url: urlOf(`${FILE}/x`), sortOrder: 1 });
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(false);
        });
    });

    it('counts an archived photo and one of a deleted listing, which can both come back', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await addPhoto(tx, venueId, { state: 'archived', archivedAt: new Date() });
            await tx.update(venues).set({ deletedAt: new Date() }).where(eq(venues.id, venueId));
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(true);
        });
    });

    it.each([
        ['removed', { deletedAt: new Date() }],
        ['marked by a purge', { remoteDeletionPendingAt: new Date() }]
    ])('does not count a photo row %s', async (_name, values) => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await addPhoto(tx, venueId, values);
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(false);
        });
    });

    it('sees the URL inside a JSON column, even on a deleted destination', async () => {
        await withTestTransaction(async (tx) => {
            const { destinationId } = await seedVenue(tx);
            await tx
                .update(destinations)
                .set({
                    media: {
                        gallery: [{ url: urlOf(FILE), moderationState: 'APPROVED' }]
                    } as never,
                    deletedAt: new Date()
                })
                .where(eq(destinations.id, destinationId));
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(true);
        });
    });

    it('sees the file used by URL in a plain text column', async () => {
        await withTestTransaction(async (tx) => {
            const { ownerId } = await seedVenue(tx);
            await tx
                .update(users)
                .set({ image: urlOf(FILE) })
                .where(eq(users.id, ownerId));
            expect(await mediaUsageModel.isFileInUse({ publicId: FILE, tx })).toBe(true);
        });
    });

    it('treats regular expression characters of the id literally', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await addPhoto(tx, venueId, { publicId: null, url: urlOf(`${FOLDER}a(1)+b`) });
            const inUse = (name: string) =>
                mediaUsageModel.isFileInUse({ publicId: `${FOLDER}${name}`, tx });
            expect(await inUse('a(1)+b')).toBe(true);
            expect(await inUse('a.1.+b')).toBe(false);
        });
    });
});

describe('mediaUsageModel.isFolderInUse', () => {
    it.each([
        ['public id', { url: 'https://cdn.example.test/a.jpg' }],
        ['URL', { publicId: null }]
    ])('sees a file of the folder by %s', async (_name, values) => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            expect(await mediaUsageModel.isFolderInUse({ prefix: FOLDER, tx })).toBe(false);
            await addPhoto(tx, venueId, values);
            expect(await mediaUsageModel.isFolderInUse({ prefix: FOLDER, tx })).toBe(true);
        });
    });
});
