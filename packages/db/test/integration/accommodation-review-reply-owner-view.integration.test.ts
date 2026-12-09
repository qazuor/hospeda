/**
 * Integration test: the owner-view reply readers of HOS-2926.
 *
 * - `findOwnerViewByReviewIds` returns the LIVE reply of each review in EVERY
 *   moderation state (the author sees their PENDING and REJECTED replies) and
 *   never a soft-deleted one.
 * - `accommodationReviewUnansweredConditions`, AND-ed with the APPROVED +
 *   ACTIVE + not-deleted filters, selects exactly the set the owner panel
 *   counts with `countReceivedByOwner({ unanswered: true })`, including the
 *   rule that hides the reviews of a PURGED listing.
 */
import { LifecycleStatusEnum, ModerationStatusEnum, PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { AccommodationReviewModel } from '../../src/models/accommodation/accommodationReview.model.ts';
import {
    AccommodationReviewReplyModel,
    accommodationReviewUnansweredConditions
} from '../../src/models/accommodation/accommodationReviewReply.model.ts';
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
    const reviewers = Array.from({ length: 6 }, () => testData.user());
    const destination = testData.destination();
    await tx.insert(users).values([owner, ...reviewers]);
    await tx.insert(destinations).values(destination);
    const createListing = () =>
        new AccommodationModel().create(
            {
                ownerId: owner.id,
                destinationId: destination.id,
                summary: 'summary',
                description: 'description',
                name: `Owner view ${crypto.randomUUID()}`,
                slug: `owner-view-${crypto.randomUUID()}`,
                type: 'CABIN'
            } as never,
            tx
        );
    const own = await createListing();
    const purged = await createListing();
    await tx
        .update(accommodations)
        .set({ publicationStatus: PublicationStatusEnum.PURGED } as never)
        .where(eq(accommodations.id, purged.id));
    const addReview = async (
        userId: string,
        extra: Record<string, unknown> = {},
        accommodationId: string = own.id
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
    return { owner, reviewers, own, purged, addReview };
}

describe('AccommodationReviewReplyModel.findOwnerViewByReviewIds (HOS-2926)', () => {
    it('returns live replies in every moderation state and skips deleted ones', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const f = await seed(tx);
            const reviewers = f.reviewers;
            const approved = await f.addReview(reviewers[0]?.id ?? '');
            const pending = await f.addReview(reviewers[1]?.id ?? '');
            const rejected = await f.addReview(reviewers[2]?.id ?? '');
            const deleted = await f.addReview(reviewers[3]?.id ?? '');
            const none = await f.addReview(reviewers[4]?.id ?? '');
            await tx.insert(accommodationReviewReplies).values([
                { reviewId: approved, authorUserId: f.owner.id, content: 'A' },
                {
                    reviewId: pending,
                    authorUserId: f.owner.id,
                    content: 'P',
                    moderationState: ModerationStatusEnum.PENDING
                },
                {
                    reviewId: rejected,
                    authorUserId: f.owner.id,
                    content: 'R',
                    moderationState: ModerationStatusEnum.REJECTED
                },
                {
                    reviewId: deleted,
                    authorUserId: f.owner.id,
                    content: 'D',
                    deletedAt: new Date()
                }
            ]);

            // Act
            const rows = await new AccommodationReviewReplyModel().findOwnerViewByReviewIds(
                { reviewIds: [approved, pending, rejected, deleted, none] },
                tx
            );

            // Assert
            const byReview = new Map(rows.map((row) => [row.reviewId, row]));
            expect(rows).toHaveLength(3);
            expect(byReview.get(approved)?.moderationState).toBe('APPROVED');
            expect(byReview.get(pending)?.moderationState).toBe('PENDING');
            expect(byReview.get(rejected)?.moderationState).toBe('REJECTED');
            expect(byReview.get(rejected)?.content).toBe('R');
            expect(byReview.has(deleted)).toBe(false);
            expect(byReview.has(none)).toBe(false);
        });
    });

    it('answers an empty list without querying for no ids', async () => {
        const rows = await new AccommodationReviewReplyModel().findOwnerViewByReviewIds({
            reviewIds: []
        });
        expect(rows).toEqual([]);
    });
});

describe('accommodationReviewUnansweredConditions (HOS-2926)', () => {
    it('selects the same reviews the panel counts as unanswered', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const f = await seed(tx);
            const reviewers = f.reviewers;
            const unanswered = await f.addReview(reviewers[0]?.id ?? '');
            const answered = await f.addReview(reviewers[1]?.id ?? '');
            const replyDeleted = await f.addReview(reviewers[2]?.id ?? '');
            await f.addReview(reviewers[3]?.id ?? '', {
                moderationState: ModerationStatusEnum.PENDING
            });
            // Public and unanswered, but its listing is PURGED: neither side may count it.
            const onPurged = await f.addReview(reviewers[4]?.id ?? '', {}, f.purged.id);
            await tx.insert(accommodationReviewReplies).values([
                { reviewId: answered, authorUserId: f.owner.id, content: 'Gracias' },
                {
                    reviewId: replyDeleted,
                    authorUserId: f.owner.id,
                    content: 'Gracias',
                    deletedAt: new Date()
                }
            ]);
            const where = {
                accommodationId: [f.own.id, f.purged.id],
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                moderationState: ModerationStatusEnum.APPROVED,
                deletedAt: null
            };

            // Act
            const page = await new AccommodationReviewModel().findAll(
                where,
                { page: 1, pageSize: 50 },
                [...accommodationReviewUnansweredConditions()],
                tx
            );
            const panelCount = await new AccommodationReviewReplyModel().countReceivedByOwner(
                { ownerId: f.owner.id, unanswered: true },
                tx
            );

            // Assert
            expect(page.items.map((row) => row.id).sort()).toEqual(
                [unanswered, replyDeleted].sort()
            );
            expect(page.items.map((row) => row.id)).not.toContain(onPurged);
            expect(page.total).toBe(panelCount);
            expect(panelCount).toBe(2);
        });
    });
});
