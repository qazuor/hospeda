/**
 * HOS-4578: the sponsorship list says who sponsors and what is sponsored, against the real
 * database, with one query per type whatever the rows.
 */
import { eq, events } from '@repo/db';
import { SponsorshipTargetTypeEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { nameSponsorships } from '../../../src/services/sponsorship/name-sponsorships.js';
import { closeServiceTestPool, seedAccommodation, seedEvent, seedPost } from './helpers.js';
import { inTransaction } from './support/counted-transaction.js';

afterAll(closeServiceTestPool);

describe('nameSponsorships (HOS-4578)', () => {
    it('names the sponsor and the event or post, one query per type, keeping the rows', async () => {
        await inTransaction(async (tx, queries) => {
            const { userId } = await seedAccommodation(tx);
            const { eventId } = await seedEvent(tx);
            const { postId } = await seedPost(tx);
            await tx.update(events).set({ deletedAt: new Date() }).where(eq(events.id, eventId));
            const gone = crypto.randomUUID();
            const { EVENT, POST } = SponsorshipTargetTypeEnum;
            const items = [
                { id: 'a', sponsorUserId: userId, targetType: POST, targetId: postId },
                { id: 'b', sponsorUserId: userId, targetType: EVENT, targetId: eventId },
                { id: 'c', sponsorUserId: userId, targetType: EVENT, targetId: gone }
            ];
            queries.length = 0;

            const named = await nameSponsorships({ items, tx });

            expect(queries).toHaveLength(3);
            expect(named.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
            for (const row of named) {
                expect(row.sponsor).toMatchObject({ type: 'user', id: userId, name: 'Seed Owner' });
            }
            expect(named.map(({ target }) => target)).toMatchObject([
                { type: 'post', id: postId, name: 'Seed Post', status: 'ok' },
                { type: 'event', id: eventId, name: 'Seed Event', status: 'deleted' },
                { type: 'event', id: gone, name: null, status: 'missing' }
            ]);
        });
    });

    it('sends no query for an empty page', async () => {
        await inTransaction(async (tx, queries) => {
            queries.length = 0;
            expect(await nameSponsorships({ items: [], tx })).toEqual([]);
            expect(queries).toEqual([]);
        });
    });
});
