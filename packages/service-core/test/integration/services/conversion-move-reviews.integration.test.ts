/**
 * HOS-55 U13.10 — the reviews of a merge: one per person, nothing lost, and the average of what is
 * left (AC-18.9), against PostgreSQL.
 */
import { sql } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { arrange, MERGE_STEPS } from './apply-conversion.helpers';
import {
    at,
    cleanGuests,
    expectNothingChanged,
    guestRows,
    previewOf,
    seedGuest,
    seedReview,
    statsOf
} from './conversion-guests.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterEach(cleanGuests);
afterAll(closeServiceTestPool);

const LOW = '00000000-0000-4000-8000-0000000000a1';
const HIGH = 'f0000000-0000-4000-8000-0000000000a1';

/** The reviews of one listing, as `id → row`. */
const reviewsOf = async (id: string) =>
    new Map((await guestRows([id])).reviews.map((row) => [row.id as string, row]));
const without = (row: Record<string, unknown> | undefined, ...keys: string[]) =>
    Object.fromEntries(Object.entries(row ?? {}).filter(([key]) => !keys.includes(key)));

/** Two replies, one of them deleted, with every column filled. */
const repliesOf = (userId: string) => [
    {
        id: crypto.randomUUID(),
        content: 'Borrada',
        createdAt: at(3),
        updatedAt: at(4),
        deletedAt: at(4),
        deletedById: userId
    },
    {
        id: crypto.randomUUID(),
        content: 'Viva',
        createdAt: at(5),
        updatedAt: at(6),
        editedAt: at(6),
        moderationState: 'REJECTED' as const,
        moderationReason: 'Motivo',
        moderatedAt: at(6),
        moderatedById: userId
    }
];

describe('AC-18.9: a person who reviewed two of the listings', () => {
    it('keeps the recent one when it is in an origin, and the other goes there untouched', async () => {
        const guest = await seedGuest();
        let own = '';
        let recent = '';
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                own = await seedReview(
                    {
                        userId: guest,
                        accommodationId: target as string,
                        createdAt: at(1),
                        updatedAt: at(2),
                        createdById: guest,
                        updatedById: guest,
                        moderationState: 'REJECTED',
                        moderationReason: 'Motivo',
                        moderatedAt: at(2),
                        moderatedById: guest,
                        ownerNotifiedAt: at(2),
                        adminInfo: { notes: 'Nota' } as never,
                        averageRating: 2.75
                    },
                    repliesOf(guest)
                );
                recent = await seedReview(
                    { userId: guest, accommodationId: origin as string, createdAt: at(9) },
                    repliesOf(guest)
                );
                // A `Date` cannot hold these microseconds.
                await getServiceTestDb().execute(sql`
                    INSERT INTO accommodation_reviews (id, accommodation_id, user_id, rating, created_at)
                    VALUES (${LOW}, ${target}, ${await seedGuest()}, '{}', '2026-10-01T10:00:00.123456Z')`);
            }
        });
        const before = await guestRows([merge.targetId, merge.sourceId]);
        const old = before.reviews.find(({ id }) => id === own);

        const { snapshot, result } = await merge.apply({ steps: MERGE_STEPS });

        const target = await reviewsOf(merge.targetId);
        const origin = await reviewsOf(merge.sourceId);
        expect([...target.keys()].sort()).toEqual([LOW, recent].sort());
        expect([...origin.keys()]).toEqual([own]);
        // Every column, dates and moderation included, except the listing.
        expect(without(origin.get(own), 'accommodation_id')).toEqual(
            without(old, 'accommodation_id')
        );
        expect(without(target.get(recent), 'accommodation_id', 'updated_at')).toEqual(
            without(
                before.reviews.find(({ id }) => id === recent),
                'accommodation_id',
                'updated_at'
            )
        );
        expect((await guestRows([merge.targetId, merge.sourceId])).replies).toEqual(before.replies);
        expect(before.replies).toHaveLength(4);
        expect(result).toMatchObject({ reviews: 1, repeatedReviews: 1, returnedReviews: 1 });
        expect((snapshot as { moved: { reviews: unknown } }).moved.reviews).toEqual([
            { id: recent, listingId: merge.sourceId, into: merge.targetId },
            { id: own, listingId: merge.targetId, into: merge.sourceId }
        ]);
    });

    it('keeps the microseconds of the one that leaves its place', async () => {
        const guest = await seedGuest();
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                // Less than a millisecond apart: only PostgreSQL knows which is the recent one.
                await getServiceTestDb().execute(sql`
                    INSERT INTO accommodation_reviews (id, accommodation_id, user_id, rating, created_at, updated_at)
                    VALUES (${HIGH}, ${target}, ${guest}, '{}', '2026-10-01T10:00:00.123456Z', '2026-10-02T10:00:00.654321Z'),
                           (${LOW}, ${origin}, ${guest}, '{}', '2026-10-01T10:00:00.123457Z', now())`);
            }
        });
        const old = (await reviewsOf(merge.targetId)).get(HIGH);

        await merge.apply({ steps: MERGE_STEPS });

        expect([...(await reviewsOf(merge.targetId)).keys()]).toEqual([LOW]);
        const moved = (await reviewsOf(merge.sourceId)).get(HIGH);
        expect(moved?.created_at).toContain('.123456');
        expect(moved?.updated_at).toContain('.654321');
        expect(without(moved, 'accommodation_id')).toEqual(without(old, 'accommodation_id'));
    });

    it('keeps the one of the listing that stays when it is the recent one', async () => {
        const guest = await seedGuest();
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                await seedReview(
                    { userId: guest, accommodationId: target as string, createdAt: at(9) },
                    repliesOf(guest)
                );
                await seedReview({
                    userId: guest,
                    accommodationId: origin as string,
                    createdAt: at(1)
                });
            }
        });
        const ids = [merge.targetId, merge.sourceId];
        const before = await guestRows(ids);

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        expect(await guestRows(ids)).toEqual(before);
        expect(result).toMatchObject({ reviews: 0, repeatedReviews: 1, returnedReviews: 0 });
    });

    it.each([
        ['the listing that stays', HIGH, LOW],
        ['an origin', LOW, HIGH]
    ])('of the same instant keeps the greater id, in %s', async (_where, ofTarget, ofOrigin) => {
        const guest = await seedGuest();
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                const same = { userId: guest, createdAt: at(1) };
                await seedReview({ ...same, id: ofTarget, accommodationId: target as string });
                await seedReview({ ...same, id: ofOrigin, accommodationId: origin as string });
            }
        });

        await merge.apply({ steps: MERGE_STEPS });

        expect([...(await reviewsOf(merge.targetId)).keys()]).toEqual([HIGH]);
        expect([...(await reviewsOf(merge.sourceId)).keys()]).toEqual([LOW]);
    });

    it('gives the place of a deleted one to the live one, and never revives it', async () => {
        const [first, second] = [await seedGuest(), await seedGuest()];
        let deleted = '';
        let live = '';
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                // The deleted one is more recent, and it still does not win.
                deleted = await seedReview(
                    {
                        userId: first,
                        accommodationId: target as string,
                        createdAt: at(20),
                        deletedAt: at(21),
                        deletedById: first
                    },
                    repliesOf(first)
                );
                live = await seedReview({
                    userId: first,
                    accommodationId: origin as string,
                    createdAt: at(1)
                });
                // All deleted: nothing of this person moves.
                for (const accommodationId of [target as string, origin as string]) {
                    await seedReview({ userId: second, accommodationId, deletedAt: at(2) });
                }
            }
        });
        const before = await guestRows([merge.targetId, merge.sourceId]);

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        const target = await reviewsOf(merge.targetId);
        const origin = await reviewsOf(merge.sourceId);
        expect(target.get(live)?.deleted_at).toBeNull();
        expect(target.has(deleted)).toBe(false);
        expect(without(origin.get(deleted), 'accommodation_id')).toEqual(
            without(
                before.reviews.find(({ id }) => id === deleted),
                'accommodation_id'
            )
        );
        for (const listing of [target, origin]) {
            expect([...listing.values()].filter(({ user_id }) => user_id === second)).toHaveLength(
                1
            );
        }
        expect((await guestRows([merge.targetId, merge.sourceId])).replies).toEqual(before.replies);
        expect(result).toMatchObject({ reviews: 1, repeatedReviews: 0, returnedReviews: 0 });
    });
});

describe('the average', () => {
    it('is the one of a single review per person, without the pending ones, in every listing', async () => {
        const [three, one, pending, only] = await Promise.all([
            seedGuest(),
            seedGuest(),
            seedGuest(),
            seedGuest()
        ]);
        const merge = await arrange({
            kind: 'MERGE',
            origins: 2,
            prepare: async ([target, first, second]) => {
                const add = (
                    userId: string,
                    accommodationId: string | undefined,
                    day: number,
                    averageRating: number,
                    moderationState: 'APPROVED' | 'PENDING' = 'APPROVED'
                ) =>
                    seedReview({
                        userId,
                        accommodationId: accommodationId as string,
                        createdAt: at(day),
                        averageRating,
                        moderationState
                    });
                await add(three, target, 1, 1);
                await add(three, first, 3, 5);
                await add(three, second, 2, 2);
                await add(one, second, 1, 4);
                await add(pending, first, 1, 1, 'PENDING');
                await add(only, target, 1, 3);
            }
        });
        const { moves, notices } = await previewOf(merge);
        const repeated = notices.find(({ code }) => code === 'REPEATED_REVIEWS');

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        // 5 of `three`, 4 of `one` and 3 of `only`; the pending one came and does not count.
        expect(await statsOf(merge.targetId)).toEqual({ reviewsCount: 3, averageRating: 4 });
        expect([...(await reviewsOf(merge.targetId)).keys()]).toHaveLength(4);
        // The first origin received the 1 of the listing that stays; the second kept its 2.
        expect(await statsOf(merge.sourceIds[0] as string)).toEqual({
            reviewsCount: 1,
            averageRating: 1
        });
        expect(await statsOf(merge.sourceIds[1] as string)).toEqual({
            reviewsCount: 1,
            averageRating: 2
        });
        const counts = result as Record<string, number>;
        expect(repeated).toMatchObject({ count: 2 });
        expect(counts.repeatedReviews).toBe(2);
        expect(
            (counts.reviews ?? 0) + (counts.repeatedReviews ?? 0) - (counts.returnedReviews ?? 0)
        ).toBe(moves.reviews);
    });
});

describe('what does not change', () => {
    it('is everything, when a step fails after moving them', async () => {
        const guest = await seedGuest();
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                await seedReview(
                    { userId: guest, accommodationId: target as string, createdAt: at(1) },
                    repliesOf(guest)
                );
                for (const userId of [guest, await seedGuest()]) {
                    await seedReview({
                        userId,
                        accommodationId: origin as string,
                        createdAt: at(2)
                    });
                }
            }
        });

        expect((await expectNothingChanged(merge, 'reviews')).reviews).toBe(2);
    });

    it('is the reviews of a listing that is converted alone', async () => {
        const guest = await seedGuest();
        const alone = await arrange({
            prepare: async ([target]) => {
                await seedReview(
                    { userId: guest, accommodationId: target as string },
                    repliesOf(guest)
                );
            }
        });
        const before = await guestRows([alone.targetId]);

        const { result, snapshot } = await alone.apply();

        expect(await guestRows([alone.targetId])).toEqual(before);
        expect(result).not.toHaveProperty('reviews');
        expect((snapshot as { moved: object }).moved).not.toHaveProperty('reviews');
    });
});
