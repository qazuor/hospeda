/**
 * Integration test: AccommodationReviewReplyModel.countReceivedByOwner (HOS-2756).
 *
 * The count must apply the same filter as `findReceivedByOwner`: publicly visible
 * reviews (APPROVED, ACTIVE, not deleted) on the owner's own, non-deleted
 * accommodations; `unanswered` leaves out reviews that carry a LIVE reply (a
 * soft-deleted reply frees the slot).
 */
import { LifecycleStatusEnum, ModerationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { AccommodationReviewReplyModel } from '../../src/models/accommodation/accommodationReviewReply.model.ts';
import { accommodations } from '../../src/schemas/accommodation/accommodation.dbschema.ts';
import { accommodationReviews } from '../../src/schemas/accommodation/accommodation_review.dbschema.ts';
import { accommodationReviewReplies } from '../../src/schemas/accommodation/accommodation_review_reply.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const RATING = {
    cleanliness: 5,
    hospitality: 5,
    services: 5,
    accuracy: 5,
    communication: 5,
    location: 5
};

async function seed(tx: DrizzleClient) {
    const owner = testData.user();
    const stranger = testData.user();
    const reviewerA = testData.user();
    const reviewerB = testData.user();
    const reviewerC = testData.user();
    const reviewerD = testData.user();
    const reviewerE = testData.user();
    const destination = testData.destination();
    await tx
        .insert(users)
        .values([owner, stranger, reviewerA, reviewerB, reviewerC, reviewerD, reviewerE]);
    await tx.insert(destinations).values(destination);
    const make = (ownerId: string, label: string) =>
        new AccommodationModel().create(
            {
                ownerId,
                destinationId: destination.id,
                summary: 'summary',
                description: 'description',
                name: `Count received ${label} ${crypto.randomUUID()}`,
                slug: `count-received-${label}-${crypto.randomUUID()}`,
                type: 'CABIN'
            } as never,
            tx
        );
    const own = await make(owner.id, 'own');
    const foreign = await make(stranger.id, 'foreign');
    const addReview = async (
        accommodationId: string,
        userId: string,
        extra: Record<string, unknown> = {}
    ) => {
        const [row] = await tx
            .insert(accommodationReviews)
            .values({
                accommodationId,
                userId,
                rating: RATING,
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                moderationState: ModerationStatusEnum.APPROVED,
                ...extra
            } as never)
            .returning({ id: accommodationReviews.id });
        if (!row) throw new Error('review insert failed');
        return row.id;
    };
    return {
        owner,
        stranger,
        reviewerA,
        reviewerB,
        reviewerC,
        reviewerD,
        reviewerE,
        own,
        foreign,
        addReview
    };
}

describe('AccommodationReviewReplyModel.countReceivedByOwner (HOS-2756)', () => {
    it('counts unanswered visible reviews only on the owner own accommodations', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const f = await seed(tx);
            const model = new AccommodationReviewReplyModel();
            const unanswered = await f.addReview(f.own.id, f.reviewerA.id);
            const answered = await f.addReview(f.own.id, f.reviewerB.id);
            const replyDeleted = await f.addReview(f.own.id, f.reviewerC.id);
            await f.addReview(f.own.id, f.reviewerD.id, {
                moderationState: ModerationStatusEnum.PENDING
            });
            await f.addReview(f.own.id, f.reviewerE.id, { deletedAt: new Date() });
            await f.addReview(f.foreign.id, f.reviewerA.id);
            await tx.insert(accommodationReviewReplies).values([
                { reviewId: answered, authorUserId: f.owner.id, content: 'Gracias' },
                {
                    reviewId: replyDeleted,
                    authorUserId: f.owner.id,
                    content: 'Gracias',
                    deletedAt: new Date()
                }
            ]);

            // Act
            const unansweredCount = await model.countReceivedByOwner(
                { ownerId: f.owner.id, unanswered: true },
                tx
            );
            const allCount = await model.countReceivedByOwner(
                { ownerId: f.owner.id, unanswered: false },
                tx
            );
            const listed = await model.findReceivedByOwner(
                { ownerId: f.owner.id, unanswered: true, page: 1, pageSize: 50 },
                tx
            );

            // Assert
            expect(unansweredCount).toBe(2);
            expect(allCount).toBe(3);
            expect(listed.total).toBe(unansweredCount);
            expect(listed.items.map((r) => r.id).sort()).toEqual([unanswered, replyDeleted].sort());
        });
    });

    it('returns 0 for an owner without accommodations', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);

            const count = await new AccommodationReviewReplyModel().countReceivedByOwner(
                { ownerId: owner.id, unanswered: true },
                tx
            );

            expect(count).toBe(0);
        });
    });

    it('excludes reviews on a soft-deleted accommodation', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            await f.addReview(f.own.id, f.reviewerA.id);
            await tx
                .update(accommodations)
                .set({ deletedAt: new Date() })
                .where(eq(accommodations.id, f.own.id));

            const count = await new AccommodationReviewReplyModel().countReceivedByOwner(
                { ownerId: f.owner.id, unanswered: true },
                tx
            );

            expect(count).toBe(0);
        });
    });
});
