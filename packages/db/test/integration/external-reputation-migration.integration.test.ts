import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { accommodations, destinations, users, venues } from '../../src/schemas/index.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

it('preserves legacy reputation rows, accepts venue rows and rejects mixed parents', async () => {
    const migration = readFileSync(
        new URL('../../src/migrations/0311_lonely_earthquake.sql', import.meta.url),
        'utf8'
    );
    await withTestTransaction(async (tx) => {
        const owner = testData.user();
        const destination = testData.destination();
        await tx.insert(users).values(owner);
        await tx.insert(destinations).values(destination);
        const fixture = {
            name: 'Reputation test',
            summary: 'Summary',
            description: 'Description',
            ownerId: owner.id,
            destinationId: destination.id,
            publicationStatus: 'DRAFT' as const,
            inactiveSince: new Date(),
            deadlinesVersion: 1
        };
        const [accommodation] = await tx
            .insert(accommodations)
            .values({ ...fixture, slug: `hotel-${crypto.randomUUID()}`, type: 'CABIN' })
            .returning({ id: accommodations.id });
        const [venue] = await tx
            .insert(venues)
            .values({
                ...fixture,
                slug: `venue-${crypto.randomUUID()}`,
                type: 'RESTAURANT',
                businessLines: ['food']
            })
            .returning({ id: venues.id });
        if (!accommodation || !venue) throw new Error('Missing parent fixtures');

        await tx.execute(sql`CREATE SCHEMA reputation_upgrade_test`);
        await tx.execute(sql`SET LOCAL search_path TO reputation_upgrade_test, public`);
        await tx.execute(sql`CREATE TABLE venues (id uuid PRIMARY KEY)`);
        await tx.execute(sql`CREATE TABLE experiences (id uuid PRIMARY KEY)`);
        await tx.execute(sql`CREATE TABLE accommodation_external_listings (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(), accommodation_id uuid NOT NULL REFERENCES public.accommodations(id),
            platform text NOT NULL, url text NOT NULL, deleted_at timestamptz
        )`);
        await tx.execute(sql`CREATE TABLE accommodation_external_reputation (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(), accommodation_id uuid NOT NULL REFERENCES public.accommodations(id),
            platform text NOT NULL, listing_id uuid NOT NULL REFERENCES accommodation_external_listings(id), rating numeric
        )`);
        await tx.execute(sql`WITH legacy AS (
            INSERT INTO accommodation_external_listings (accommodation_id, platform, url)
            VALUES (${accommodation.id}, 'BOOKING', 'https://example.com/legacy') RETURNING id
        ) INSERT INTO accommodation_external_reputation (accommodation_id, platform, listing_id, rating)
          SELECT ${accommodation.id}, 'BOOKING', id, 8.5 FROM legacy`);

        for (const statement of migration.split('--> statement-breakpoint')) {
            await tx.execute(sql.raw(statement));
        }
        const legacy = await tx.execute(sql`SELECT l.url, r.rating, l.venue_id, r.experience_id
            FROM accommodation_external_listings l JOIN accommodation_external_reputation r ON r.listing_id = l.id
            WHERE l.accommodation_id = ${accommodation.id}`);
        expect(legacy.rows).toEqual([
            {
                url: 'https://example.com/legacy',
                rating: '8.5',
                venue_id: null,
                experience_id: null
            }
        ]);

        const venueLink =
            await tx.execute(sql`INSERT INTO accommodation_external_listings (venue_id, platform, url)
            VALUES (${venue.id}, 'GOOGLE', 'https://maps.google.com') RETURNING id`);
        const externalId = venueLink.rows[0]?.id;
        await tx.execute(sql`INSERT INTO accommodation_external_reputation (venue_id, platform, listing_id)
            VALUES (${venue.id}, 'GOOGLE', ${externalId})`);

        await expect(
            tx.transaction(async (savepoint) =>
                savepoint.execute(sql`
            INSERT INTO accommodation_external_listings (accommodation_id, venue_id, platform, url)
            VALUES (${accommodation.id}, ${venue.id}, 'OTHER', 'https://example.com/mixed')
        `)
            )
        ).rejects.toMatchObject({
            cause: {
                code: '23514',
                constraint: 'accommodation_external_listings_exactly_one_listing'
            }
        });
        await expect(
            tx.transaction(async (savepoint) =>
                savepoint.execute(sql`
            INSERT INTO accommodation_external_reputation (accommodation_id, venue_id, platform, listing_id)
            VALUES (${accommodation.id}, ${venue.id}, 'OTHER', ${externalId})
        `)
            )
        ).rejects.toMatchObject({
            cause: {
                code: '23514',
                constraint: 'accommodation_external_reputation_exactly_one_listing'
            }
        });
    });
});
