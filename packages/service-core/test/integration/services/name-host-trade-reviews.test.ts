/**
 * HOS-4586: the host-trade moderation queues say who each text is about, who wrote it and which
 * review a reply answers, against the real database, with one query per type whatever the rows.
 */
import { type DrizzleClient, eq, hostTradeReviewReplies, hostTradeReviews, users } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
    nameHostTradeReplies,
    nameHostTradeReviews
} from '../../../src/services/hostTrade/name-host-trade-reviews.js';
import { closeServiceTestPool, seedAccommodation } from './helpers.js';
import { inTransaction } from './support/counted-transaction.js';
import { seedHostTrade } from './support/entity-ref-fixtures.js';

afterAll(closeServiceTestPool);

describe('host-trade moderation names (HOS-4586)', () => {
    /** Two reviews of one provider by different hosts, each answered by the provider's account. */
    async function seedModeration(tx: DrizzleClient) {
        const first = await seedAccommodation(tx);
        const second = await seedAccommodation(tx);
        const provider = await seedAccommodation(tx);
        const rename = (id: string, displayName: string) =>
            tx.update(users).set({ displayName }).where(eq(users.id, id));
        await rename(first.userId, 'Ana Anfitriona');
        await rename(second.userId, 'Beto Anfitrión');
        await rename(provider.userId, 'Pablo Plomero');
        const hostTradeId = await seedHostTrade(tx, first.destinationId);
        const reviews = await tx
            .insert(hostTradeReviews)
            .values([
                {
                    hostTradeId,
                    hostUserId: first.userId,
                    overallRating: 2,
                    respectedBenefit: false,
                    content: 'Llegó tarde.'
                },
                {
                    hostTradeId,
                    hostUserId: second.userId,
                    overallRating: 5,
                    respectedBenefit: true,
                    deletedAt: new Date()
                }
            ])
            .returning();
        const replies = await tx
            .insert(hostTradeReviewReplies)
            .values(
                reviews.map((review) => ({
                    reviewId: review.id,
                    authorUserId: provider.userId,
                    content: `Respuesta a ${review.overallRating}`
                }))
            )
            .returning();
        return { hostTradeId, reviews, replies };
    }

    it('names the provider and the author of each review with one query per type', async () => {
        await inTransaction(async (tx, queries) => {
            const { hostTradeId, reviews } = await seedModeration(tx);
            queries.length = 0;

            const named = await nameHostTradeReviews({ items: reviews, tx });

            expect(queries).toHaveLength(2);
            expect(named.map(({ id }) => id)).toEqual(reviews.map(({ id }) => id));
            for (const row of named) {
                expect(row.provider).toMatchObject({
                    type: 'hostTrade',
                    id: hostTradeId,
                    name: 'Plomería López'
                });
            }
            expect(named.map(({ author }) => author.name)).toEqual([
                'Ana Anfitriona',
                'Beto Anfitrión'
            ]);
        });
    });

    it('adds to each reply the review it answers, even a deleted one', async () => {
        await inTransaction(async (tx, queries) => {
            const { hostTradeId, replies } = await seedModeration(tx);
            queries.length = 0;

            const named = await nameHostTradeReplies({ items: replies, tx });

            expect(queries).toHaveLength(3);
            expect(named).toMatchObject([
                {
                    content: 'Respuesta a 2',
                    provider: { id: hostTradeId, name: 'Plomería López' },
                    author: { name: 'Pablo Plomero' },
                    review: {
                        overallRating: 2,
                        content: 'Llegó tarde.',
                        createdAt: expect.any(Date),
                        deletedAt: null,
                        author: { name: 'Ana Anfitriona' }
                    }
                },
                {
                    content: 'Respuesta a 5',
                    provider: { id: hostTradeId, name: 'Plomería López' },
                    author: { name: 'Pablo Plomero' },
                    review: {
                        overallRating: 5,
                        content: null,
                        deletedAt: expect.any(Date),
                        author: { name: 'Beto Anfitrión' }
                    }
                }
            ]);
        });
    });
});
