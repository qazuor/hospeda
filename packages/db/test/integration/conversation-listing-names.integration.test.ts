import { afterAll, describe, expect, it, vi } from 'vitest';
import { readConversationListingNames } from '../../src/models/conversation/conversation-listing.query.ts';
import { accommodations } from '../../src/schemas/accommodation/accommodation.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experiences } from '../../src/schemas/experience/experiences.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venues } from '../../src/schemas/venue/venue.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

describe('readConversationListingNames', () => {
    it('reads names in at most one select per vertical, including deleted listings and shared IDs', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            const destination = testData.destination();
            await tx.insert(users).values(owner);
            await tx.insert(destinations).values(destination);
            const id = crypto.randomUUID();
            const base = {
                id,
                ownerId: owner.id,
                destinationId: destination.id,
                publicationStatus: 'DRAFT' as const,
                inactiveSince: new Date(),
                deadlinesVersion: 1,
                summary: 'Fixture summary',
                description: 'Fixture description'
            };
            await tx.insert(accommodations).values({
                ...base,
                name: 'Cabin',
                slug: `cabin-${id}`,
                type: 'CABIN',
                deletedAt: new Date()
            });
            await tx.insert(venues).values({
                ...base,
                name: 'Venue',
                slug: `venue-${id}`,
                type: 'RESTAURANT',
                businessLines: ['food']
            });
            await tx
                .insert(experiences)
                .values({ ...base, name: 'Kayak', slug: `kayak-${id}`, type: 'KAYAK_RENTAL' });
            const select = vi.spyOn(tx, 'select');
            const accommodation = { accommodationId: id };

            const names = await readConversationListingNames({
                tx,
                items: [
                    accommodation,
                    accommodation,
                    { venueId: id },
                    { experienceId: id },
                    { experienceId: crypto.randomUUID() },
                    {}
                ]
            });

            expect(names).toEqual(
                new Map([
                    [`accommodation:${id}`, { id, vertical: 'accommodation', name: 'Cabin' }],
                    [`venue:${id}`, { id, vertical: 'venue', name: 'Venue' }],
                    [`experience:${id}`, { id, vertical: 'experience', name: 'Kayak' }]
                ])
            );
            expect(select).toHaveBeenCalledTimes(3);
        });
    });

    it('does not query for an empty page', async () => {
        // No transaction or initialized DB is needed to resolve an empty page.
        expect(await readConversationListingNames({ items: [] })).toEqual(new Map());
    });
});
