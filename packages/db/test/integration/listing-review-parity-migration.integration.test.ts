/**
 * @file listing-review-parity-migration.integration.test.ts
 * @description HOS-3255 — the data backfill of migration 0335, replayed from the
 * committed SQL over venue reviews that predate it (no breakdown at all).
 */
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const migration = readFileSync(
    new URL('../../src/migrations/0335_hos3255_review_parity.sql', import.meta.url),
    'utf8'
);

it.each([
    ['food', ['food'], ['ambiance', 'food', 'service', 'value']],
    ['nightlife', ['nightlife'], ['ambiance', 'drinks', 'music', 'service', 'value']],
    [
        'both lines',
        ['food', 'nightlife'],
        ['ambiance', 'drinks', 'food', 'music', 'service', 'value']
    ]
])('backfills a review of a %s venue and recomputes the aggregates', async (_l, lines, keys) => {
    await withTestTransaction(async (tx) => {
        const owner = testData.user();
        const destination = testData.destination();
        await tx.insert(users).values(owner);
        await tx.insert(destinations).values(destination);
        await tx.execute(sql`ALTER TABLE venue_reviews ALTER COLUMN rating DROP NOT NULL`);
        const venue = await tx.execute(
            sql.raw(`INSERT INTO venues (slug,name,summary,description,type,owner_id,destination_id,business_lines,publication_status,inactive_since,deadlines_version)
                VALUES ('rv-${crypto.randomUUID()}','n','s','d','BAR','${owner.id}','${destination.id}',
                    ARRAY[${lines.map((line) => `'${line}'`).join(',')}],'DRAFT',now(),1)
                RETURNING id`)
        );
        const venueId = venue.rows[0]?.id as string;
        await tx.execute(sql`INSERT INTO venue_reviews
            (venue_id, user_id, rating, overall_rating, moderation_state)
            VALUES (${venueId}, ${owner.id}, NULL, 4, 'APPROVED')`);

        for (const statement of migration.split('--> statement-breakpoint')) {
            await tx.execute(sql.raw(statement));
        }

        const review = await tx.execute(sql`SELECT rating, average_rating, overall_rating
            FROM venue_reviews WHERE venue_id = ${venueId}`);
        const row = review.rows[0] as Record<string, unknown>;
        expect(Object.keys(row.rating as object).sort()).toEqual(keys);
        expect(Object.values(row.rating as object)).toEqual(keys.map(() => 4));
        expect(Number(row.average_rating)).toBe(4);
        expect(Number(row.overall_rating)).toBe(4);

        const listing = await tx.execute(sql`SELECT reviews_count, average_rating, rating
            FROM venues WHERE id = ${venueId}`);
        const aggregate = listing.rows[0] as Record<string, unknown>;
        expect(Number(aggregate.reviews_count)).toBe(1);
        expect(Number(aggregate.average_rating)).toBe(4);
        expect((aggregate.rating as Record<string, unknown>).service).toEqual({
            average: 4,
            count: 1
        });
    });
});
