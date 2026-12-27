/**
 * @file media-review-columns.integration.test.ts
 * @description HOS-4145 (AC-F2-3.3, AC-F2-3.4, columns) — the review columns of the three
 * photo tables, on a database built by the committed migrations.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { accommodationMedia } from '../../src/schemas/accommodation/accommodation_media.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experienceMedia } from '../../src/schemas/experience/experience_media.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueMedia } from '../../src/schemas/venue/venue_media.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const CASES = [
    {
        media: 'accommodation_media',
        table: accommodationMedia,
        listing: 'accommodations',
        listingColumn: 'accommodation_id',
        extraColumns: 'type',
        extraValues: "'HOTEL'"
    },
    {
        media: 'venue_media',
        table: venueMedia,
        listing: 'venues',
        listingColumn: 'venue_id',
        extraColumns: 'type, business_lines',
        extraValues: "'BAR', ARRAY['food']"
    },
    {
        media: 'experience_media',
        table: experienceMedia,
        listing: 'experiences',
        listingColumn: 'experience_id',
        extraColumns: 'type, price_from, price_unit',
        extraValues: "'TOUR_GUIDE', 1000, 'per_person'"
    }
] as const;

describe.each(CASES)('$media review columns', (fixture) => {
    /** Inserts owner, destination and listing; returns what a photo row needs. */
    async function seedListing(tx: DrizzleClient): Promise<string> {
        const owner = testData.user();
        const destination = testData.destination();
        await tx.insert(users).values(owner);
        await tx.insert(destinations).values(destination);
        const listing = await tx.execute(
            sql.raw(`INSERT INTO ${fixture.listing}
                (slug, name, summary, description, owner_id, destination_id, publication_status,
                 inactive_since, deadlines_version, ${fixture.extraColumns})
                VALUES ('mrc-${crypto.randomUUID()}', 'n', 's', 'd', '${owner.id}',
                    '${destination.id}', 'DRAFT', now(), 1, ${fixture.extraValues})
                RETURNING id`)
        );
        return listing.rows[0]?.id as string;
    }

    /** Inserts a photo naming only the columns that existed before the migration. */
    async function insertOldShapePhoto(tx: DrizzleClient, listingId: string): Promise<string> {
        const row = await tx.execute(
            sql.raw(`INSERT INTO ${fixture.media} (${fixture.listingColumn}, url, sort_order)
                VALUES ('${listingId}', 'https://example.com/photo.jpg', 0) RETURNING id`)
        );
        return row.rows[0]?.id as string;
    }

    it('reads the four columns as null on a photo that does not name them', async () => {
        await withTestTransaction(async (tx) => {
            const photoId = await insertOldShapePhoto(tx, await seedListing(tx));

            const [photo] = await tx
                .select()
                .from(fixture.table)
                .where(eq(fixture.table.id, photoId));

            expect(photo).toMatchObject({
                uploadedById: null,
                reviewedById: null,
                reviewedAt: null,
                rejectionReason: null
            });
        });
    });

    it('stores the decision, and keeps the photo with a null user when that user is deleted', async () => {
        await withTestTransaction(async (tx) => {
            const photoId = await insertOldShapePhoto(tx, await seedListing(tx));
            const uploader = testData.user();
            const reviewer = testData.user();
            await tx.insert(users).values([uploader, reviewer]);
            const reviewedAt = new Date('2026-12-20T10:00:00.000Z');
            await tx
                .update(fixture.table)
                .set({
                    moderationState: 'REJECTED',
                    uploadedById: uploader.id,
                    reviewedById: reviewer.id,
                    reviewedAt,
                    rejectionReason: 'Blurry'
                })
                .where(eq(fixture.table.id, photoId));
            const read = async () =>
                (await tx.select().from(fixture.table).where(eq(fixture.table.id, photoId)))[0];
            expect(await read()).toMatchObject({
                uploadedById: uploader.id,
                reviewedById: reviewer.id,
                reviewedAt,
                rejectionReason: 'Blurry'
            });

            await tx.delete(users).where(eq(users.id, uploader.id as string));
            await tx.delete(users).where(eq(users.id, reviewer.id as string));

            expect(await read()).toMatchObject({
                uploadedById: null,
                reviewedById: null,
                reviewedAt,
                rejectionReason: 'Blurry'
            });
        });
    });

    it('has a partial index by age over visible, live, PENDING photos only', async () => {
        await withTestTransaction(async (tx) => {
            const found = await tx.execute(
                sql`SELECT indexdef FROM pg_indexes
                    WHERE tablename = ${fixture.media} AND indexname LIKE '%\_pendingReview\_idx'`
            );

            expect(found.rows).toHaveLength(1);
            const definition = String(found.rows[0]?.indexdef);
            expect(definition).toContain('(created_at) WHERE');
            expect(definition).toMatch(/moderation_state = 'PENDING'/);
            expect(definition).toMatch(/deleted_at IS NULL/);
            expect(definition).toMatch(/\(state = 'visible'/);
        });
    });
});
