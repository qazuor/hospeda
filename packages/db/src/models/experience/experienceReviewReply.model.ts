import type { ExperienceReviewReply } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { experienceReviews } from '../../schemas/experience/experience_review.dbschema.ts';
import { experienceReviewReplies } from '../../schemas/experience/experience_review_reply.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import type {
    ListingAdminReplyRow,
    ListingOwnerReceivedReviewRow,
    ListingOwnerViewReplyRow,
    ListingPublicReplyRow,
    ListingReceivedReviewRow
} from '../listing/listing-review-reply.types.ts';
import { listingReviewsShownCondition } from '../listing/listing-reviews-shown.ts';

/** Joins a review to its LIVE (not soft-deleted) reply. */
const LIVE_REPLY_JOIN = and(
    eq(experienceReviewReplies.reviewId, experienceReviews.id),
    isNull(experienceReviewReplies.deletedAt)
);

/**
 * Model for the `experience_review_replies` table (HOS-2707).
 *
 * One LIVE reply per review (partial unique index on `review_id` where
 * `deleted_at IS NULL`). Use `findOne({ reviewId, deletedAt: null })` to read it.
 * Mirror of `AccommodationReviewReplyModel`, keyed by experience.
 */
export class ExperienceReviewReplyModel extends BaseModelImpl<ExperienceReviewReply> {
    protected table = experienceReviewReplies;
    public entityName = 'experienceReviewReplies';

    protected getTableName(): string {
        return 'experienceReviewReplies';
    }

    /**
     * Publicly visible reviews of ONE experience, newest first, each with its live
     * reply in any moderation state (the owner's view). The caller must already
     * have established that the actor owns the experience.
     *
     * @param input.listingId - The experience.
     * @param input.unanswered - Keep only reviews with no live reply.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param tx - Optional transaction client.
     */
    async findReceivedByListing(
        input: {
            readonly listingId: string;
            readonly unanswered: boolean;
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{ items: ListingReceivedReviewRow[]; total: number }> {
        const db = this.getClient(tx);
        const conditions: SQL[] = [
            eq(experienceReviews.experienceId, input.listingId),
            isNull(experienceReviews.deletedAt),
            eq(experienceReviews.lifecycleState, 'ACTIVE'),
            eq(experienceReviews.moderationState, 'APPROVED')
        ];
        if (input.unanswered) conditions.push(isNull(experienceReviewReplies.id));
        const where = and(...conditions);
        try {
            const [items, totals] = await Promise.all([
                db
                    .select({
                        id: experienceReviews.id,
                        title: experienceReviews.title,
                        content: experienceReviews.content,
                        averageRating: experienceReviews.averageRating,
                        createdAt: experienceReviews.createdAt,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName,
                        replyId: experienceReviewReplies.id,
                        replyContent: experienceReviewReplies.content,
                        replyModerationState: experienceReviewReplies.moderationState,
                        replyCreatedAt: experienceReviewReplies.createdAt,
                        replyEditedAt: experienceReviewReplies.editedAt
                    })
                    .from(experienceReviews)
                    .leftJoin(users, eq(users.id, experienceReviews.userId))
                    .leftJoin(experienceReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
                    .orderBy(desc(experienceReviews.createdAt), desc(experienceReviews.id))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(experienceReviews)
                    .leftJoin(experienceReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
            ]);
            return {
                items: items as ListingReceivedReviewRow[],
                total: Number(totals[0]?.value ?? 0)
            };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(this.entityName, 'findReceivedByListing', input, err.message, err);
        }
    }

    /**
     * Reviews received on ALL of an owner's experiences, newest first, each with the
     * experience it is on and its live reply in any moderation state (HOS-3050).
     *
     * Ownership is part of the SQL (`owner_id`), so a foreign review can never
     * appear and the caller needs no listing lookup. Only reviews the public can
     * see (APPROVED + ACTIVE, not deleted, experience not deleted or purged).
     *
     * @param input.ownerId - The experience owner.
     * @param input.unanswered - Keep only reviews with no live reply.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param tx - Optional transaction client.
     */
    async findReceivedByOwner(
        input: {
            readonly ownerId: string;
            readonly unanswered: boolean;
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{ items: ListingOwnerReceivedReviewRow[]; total: number }> {
        const db = this.getClient(tx);
        const conditions: SQL[] = [
            eq(experiences.ownerId, input.ownerId),
            isNull(experiences.deletedAt),
            listingReviewsShownCondition({ vertical: VerticalEnum.EXPERIENCE }),
            isNull(experienceReviews.deletedAt),
            eq(experienceReviews.lifecycleState, 'ACTIVE'),
            eq(experienceReviews.moderationState, 'APPROVED')
        ];
        if (input.unanswered) conditions.push(isNull(experienceReviewReplies.id));
        const where = and(...conditions);
        try {
            const [items, totals] = await Promise.all([
                db
                    .select({
                        id: experienceReviews.id,
                        listingId: experiences.id,
                        listingName: experiences.name,
                        listingSlug: experiences.slug,
                        title: experienceReviews.title,
                        content: experienceReviews.content,
                        averageRating: experienceReviews.averageRating,
                        createdAt: experienceReviews.createdAt,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName,
                        replyId: experienceReviewReplies.id,
                        replyContent: experienceReviewReplies.content,
                        replyModerationState: experienceReviewReplies.moderationState,
                        replyCreatedAt: experienceReviewReplies.createdAt,
                        replyEditedAt: experienceReviewReplies.editedAt
                    })
                    .from(experienceReviews)
                    .innerJoin(experiences, eq(experiences.id, experienceReviews.experienceId))
                    .leftJoin(users, eq(users.id, experienceReviews.userId))
                    .leftJoin(experienceReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
                    .orderBy(desc(experienceReviews.createdAt), desc(experienceReviews.id))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(experienceReviews)
                    .innerJoin(experiences, eq(experiences.id, experienceReviews.experienceId))
                    .leftJoin(experienceReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
            ]);
            return {
                items: items as ListingOwnerReceivedReviewRow[],
                total: Number(totals[0]?.value ?? 0)
            };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(this.entityName, 'findReceivedByOwner', input, err.message, err);
        }
    }

    /**
     * Live owner replies for the admin moderation queue, newest first.
     *
     * @param input.listingId - Narrow to one experience.
     * @param input.moderationState - Keep only one moderation state.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param tx - Optional transaction client.
     */
    async findAdminList(
        input: {
            readonly listingId?: string;
            readonly moderationState?: ExperienceReviewReply['moderationState'];
            readonly page: number;
            readonly pageSize: number;
            readonly oldestFirst?: boolean;
        },
        tx?: DrizzleClient
    ): Promise<{ items: ListingAdminReplyRow[]; total: number }> {
        const db = this.getClient(tx);
        const conditions: SQL[] = [isNull(experienceReviewReplies.deletedAt)];
        if (input.listingId) conditions.push(eq(experienceReviews.experienceId, input.listingId));
        if (input.moderationState) {
            conditions.push(eq(experienceReviewReplies.moderationState, input.moderationState));
        }
        const where = and(...conditions);
        try {
            const order = input.oldestFirst ? asc : desc;
            const [rows, totals] = await Promise.all([
                db
                    .select({
                        id: experienceReviewReplies.id,
                        reviewId: experienceReviewReplies.reviewId,
                        content: experienceReviewReplies.content,
                        moderationState: experienceReviewReplies.moderationState,
                        moderationReason: experienceReviewReplies.moderationReason,
                        moderatedAt: experienceReviewReplies.moderatedAt,
                        createdAt: experienceReviewReplies.createdAt,
                        editedAt: experienceReviewReplies.editedAt,
                        listingId: experienceReviews.experienceId,
                        reviewTitle: experienceReviews.title,
                        reviewContent: experienceReviews.content,
                        reviewAverageRating: experienceReviews.averageRating,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName
                    })
                    .from(experienceReviewReplies)
                    .innerJoin(
                        experienceReviews,
                        eq(experienceReviews.id, experienceReviewReplies.reviewId)
                    )
                    .leftJoin(users, eq(users.id, experienceReviews.userId))
                    .where(where)
                    .orderBy(
                        order(experienceReviewReplies.createdAt),
                        order(experienceReviewReplies.id)
                    )
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(experienceReviewReplies)
                    .innerJoin(
                        experienceReviews,
                        eq(experienceReviews.id, experienceReviewReplies.reviewId)
                    )
                    .where(where)
            ]);
            const items: ListingAdminReplyRow[] = rows.map((row) => ({
                id: row.id,
                reviewId: row.reviewId,
                content: row.content,
                moderationState: row.moderationState as ListingAdminReplyRow['moderationState'],
                moderationReason: row.moderationReason,
                moderatedAt: row.moderatedAt,
                createdAt: row.createdAt,
                editedAt: row.editedAt,
                listingId: row.listingId,
                reviewTitle: row.reviewTitle,
                reviewContent: row.reviewContent,
                reviewAverageRating: row.reviewAverageRating,
                reviewerName:
                    row.reviewerDisplayName ??
                    ([row.reviewerFirstName, row.reviewerLastName].filter(Boolean).join(' ') ||
                        null)
            }));
            return { items, total: Number(totals[0]?.value ?? 0) };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(this.entityName, 'findAdminList', input, err.message, err);
        }
    }

    /**
     * The live replies the public may see for a set of reviews: not deleted and
     * APPROVED (PENDING and REJECTED never leave the author's own view).
     *
     * @param input.reviewIds - The reviews on the page being rendered.
     * @param tx - Optional transaction client.
     */
    async findPublicByReviewIds(
        input: { readonly reviewIds: readonly string[] },
        tx?: DrizzleClient
    ): Promise<ListingPublicReplyRow[]> {
        if (input.reviewIds.length === 0) return [];
        const db = this.getClient(tx);
        try {
            return await db
                .select({
                    reviewId: experienceReviewReplies.reviewId,
                    content: experienceReviewReplies.content,
                    createdAt: experienceReviewReplies.createdAt,
                    editedAt: experienceReviewReplies.editedAt
                })
                .from(experienceReviewReplies)
                .where(
                    and(
                        inArray(experienceReviewReplies.reviewId, [...input.reviewIds]),
                        isNull(experienceReviewReplies.deletedAt),
                        eq(experienceReviewReplies.moderationState, 'APPROVED')
                    )
                );
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(this.entityName, 'findPublicByReviewIds', input, err.message, err);
        }
    }

    /**
     * The LIVE replies of a set of reviews in EVERY moderation state, for the
     * reply's own author. NOT the public view. The caller must already know the
     * reviews are on the actor's own experiences.
     *
     * @param input.reviewIds - The reviews to look up.
     * @param tx - Optional transaction client.
     */
    async findOwnerViewByReviewIds(
        input: { readonly reviewIds: readonly string[] },
        tx?: DrizzleClient
    ): Promise<ListingOwnerViewReplyRow[]> {
        if (input.reviewIds.length === 0) return [];
        const db = this.getClient(tx);
        try {
            const rows = await db
                .select({
                    id: experienceReviewReplies.id,
                    reviewId: experienceReviewReplies.reviewId,
                    content: experienceReviewReplies.content,
                    moderationState: experienceReviewReplies.moderationState,
                    createdAt: experienceReviewReplies.createdAt,
                    editedAt: experienceReviewReplies.editedAt
                })
                .from(experienceReviewReplies)
                .where(
                    and(
                        inArray(experienceReviewReplies.reviewId, [...input.reviewIds]),
                        isNull(experienceReviewReplies.deletedAt)
                    )
                );
            return rows as ListingOwnerViewReplyRow[];
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(this.entityName, 'findOwnerViewByReviewIds', input, err.message, err);
        }
    }

    /**
     * Whether an admin ever moderated a DELETED reply of this review (rejected,
     * or carries a moderator). A new reply on such a review must not skip human
     * review, or deleting and re-posting would undo the admin's decision.
     *
     * @param input.reviewId - The review.
     * @param tx - Optional transaction client.
     */
    async hasAdminModeratedDeletedReply(
        input: { readonly reviewId: string },
        tx?: DrizzleClient
    ): Promise<boolean> {
        const db = this.getClient(tx);
        try {
            const rows = await db
                .select({ id: experienceReviewReplies.id })
                .from(experienceReviewReplies)
                .where(
                    and(
                        eq(experienceReviewReplies.reviewId, input.reviewId),
                        isNotNull(experienceReviewReplies.deletedAt),
                        or(
                            eq(experienceReviewReplies.moderationState, 'REJECTED'),
                            isNotNull(experienceReviewReplies.moderatedById)
                        )
                    )
                )
                .limit(1);
            return rows.length > 0;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            throw new DbError(
                this.entityName,
                'hasAdminModeratedDeletedReply',
                input,
                err.message,
                err
            );
        }
    }
}
