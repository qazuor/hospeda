import type { VenueReviewReply } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import { venueReviews } from '../../schemas/venue/venue_review.dbschema.ts';
import { venueReviewReplies } from '../../schemas/venue/venue_review_reply.dbschema.ts';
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
    eq(venueReviewReplies.reviewId, venueReviews.id),
    isNull(venueReviewReplies.deletedAt)
);

/**
 * Model for the `venue_review_replies` table (HOS-2707).
 *
 * One LIVE reply per review (partial unique index on `review_id` where
 * `deleted_at IS NULL`). Use `findOne({ reviewId, deletedAt: null })` to read it.
 * Mirror of `AccommodationReviewReplyModel`, keyed by venue.
 */
export class VenueReviewReplyModel extends BaseModelImpl<VenueReviewReply> {
    protected table = venueReviewReplies;
    public entityName = 'venueReviewReplies';

    protected getTableName(): string {
        return 'venueReviewReplies';
    }

    /**
     * Publicly visible reviews of ONE venue, newest first, each with its live
     * reply in any moderation state (the owner's view). The caller must already
     * have established that the actor owns the venue.
     *
     * @param input.listingId - The venue.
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
            eq(venueReviews.venueId, input.listingId),
            isNull(venueReviews.deletedAt),
            eq(venueReviews.lifecycleState, 'ACTIVE'),
            eq(venueReviews.moderationState, 'APPROVED')
        ];
        if (input.unanswered) conditions.push(isNull(venueReviewReplies.id));
        const where = and(...conditions);
        try {
            const [items, totals] = await Promise.all([
                db
                    .select({
                        id: venueReviews.id,
                        title: venueReviews.title,
                        content: venueReviews.content,
                        averageRating: venueReviews.averageRating,
                        createdAt: venueReviews.createdAt,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName,
                        replyId: venueReviewReplies.id,
                        replyContent: venueReviewReplies.content,
                        replyModerationState: venueReviewReplies.moderationState,
                        replyCreatedAt: venueReviewReplies.createdAt,
                        replyEditedAt: venueReviewReplies.editedAt
                    })
                    .from(venueReviews)
                    .leftJoin(users, eq(users.id, venueReviews.userId))
                    .leftJoin(venueReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
                    .orderBy(desc(venueReviews.createdAt), desc(venueReviews.id))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(venueReviews)
                    .leftJoin(venueReviewReplies, LIVE_REPLY_JOIN)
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
     * Reviews received on ALL of an owner's venues, newest first, each with the
     * venue it is on and its live reply in any moderation state (HOS-3050).
     *
     * Ownership is part of the SQL (`owner_id`), so a foreign review can never
     * appear and the caller needs no listing lookup. Only reviews the public can
     * see (APPROVED + ACTIVE, not deleted, venue not deleted or purged).
     *
     * @param input.ownerId - The venue owner.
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
            eq(venues.ownerId, input.ownerId),
            isNull(venues.deletedAt),
            listingReviewsShownCondition({ vertical: VerticalEnum.VENUE }),
            isNull(venueReviews.deletedAt),
            eq(venueReviews.lifecycleState, 'ACTIVE'),
            eq(venueReviews.moderationState, 'APPROVED')
        ];
        if (input.unanswered) conditions.push(isNull(venueReviewReplies.id));
        const where = and(...conditions);
        try {
            const [items, totals] = await Promise.all([
                db
                    .select({
                        id: venueReviews.id,
                        listingId: venues.id,
                        listingName: venues.name,
                        listingSlug: venues.slug,
                        title: venueReviews.title,
                        content: venueReviews.content,
                        averageRating: venueReviews.averageRating,
                        createdAt: venueReviews.createdAt,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName,
                        replyId: venueReviewReplies.id,
                        replyContent: venueReviewReplies.content,
                        replyModerationState: venueReviewReplies.moderationState,
                        replyCreatedAt: venueReviewReplies.createdAt,
                        replyEditedAt: venueReviewReplies.editedAt
                    })
                    .from(venueReviews)
                    .innerJoin(venues, eq(venues.id, venueReviews.venueId))
                    .leftJoin(users, eq(users.id, venueReviews.userId))
                    .leftJoin(venueReviewReplies, LIVE_REPLY_JOIN)
                    .where(where)
                    .orderBy(desc(venueReviews.createdAt), desc(venueReviews.id))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(venueReviews)
                    .innerJoin(venues, eq(venues.id, venueReviews.venueId))
                    .leftJoin(venueReviewReplies, LIVE_REPLY_JOIN)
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
     * @param input.listingId - Narrow to one venue.
     * @param input.moderationState - Keep only one moderation state.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param tx - Optional transaction client.
     */
    async findAdminList(
        input: {
            readonly listingId?: string;
            readonly moderationState?: VenueReviewReply['moderationState'];
            readonly page: number;
            readonly pageSize: number;
            readonly oldestFirst?: boolean;
        },
        tx?: DrizzleClient
    ): Promise<{ items: ListingAdminReplyRow[]; total: number }> {
        const db = this.getClient(tx);
        const conditions: SQL[] = [isNull(venueReviewReplies.deletedAt)];
        if (input.listingId) conditions.push(eq(venueReviews.venueId, input.listingId));
        if (input.moderationState) {
            conditions.push(eq(venueReviewReplies.moderationState, input.moderationState));
        }
        const where = and(...conditions);
        try {
            const order = input.oldestFirst ? asc : desc;
            const [rows, totals] = await Promise.all([
                db
                    .select({
                        id: venueReviewReplies.id,
                        reviewId: venueReviewReplies.reviewId,
                        content: venueReviewReplies.content,
                        moderationState: venueReviewReplies.moderationState,
                        moderationReason: venueReviewReplies.moderationReason,
                        moderatedAt: venueReviewReplies.moderatedAt,
                        createdAt: venueReviewReplies.createdAt,
                        editedAt: venueReviewReplies.editedAt,
                        listingId: venueReviews.venueId,
                        reviewTitle: venueReviews.title,
                        reviewContent: venueReviews.content,
                        reviewAverageRating: venueReviews.averageRating,
                        reviewerDisplayName: users.displayName,
                        reviewerFirstName: users.firstName,
                        reviewerLastName: users.lastName
                    })
                    .from(venueReviewReplies)
                    .innerJoin(venueReviews, eq(venueReviews.id, venueReviewReplies.reviewId))
                    .leftJoin(users, eq(users.id, venueReviews.userId))
                    .where(where)
                    .orderBy(order(venueReviewReplies.createdAt), order(venueReviewReplies.id))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db
                    .select({ value: count() })
                    .from(venueReviewReplies)
                    .innerJoin(venueReviews, eq(venueReviews.id, venueReviewReplies.reviewId))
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
                    reviewId: venueReviewReplies.reviewId,
                    content: venueReviewReplies.content,
                    createdAt: venueReviewReplies.createdAt,
                    editedAt: venueReviewReplies.editedAt
                })
                .from(venueReviewReplies)
                .where(
                    and(
                        inArray(venueReviewReplies.reviewId, [...input.reviewIds]),
                        isNull(venueReviewReplies.deletedAt),
                        eq(venueReviewReplies.moderationState, 'APPROVED')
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
     * reviews are on the actor's own venues.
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
                    id: venueReviewReplies.id,
                    reviewId: venueReviewReplies.reviewId,
                    content: venueReviewReplies.content,
                    moderationState: venueReviewReplies.moderationState,
                    createdAt: venueReviewReplies.createdAt,
                    editedAt: venueReviewReplies.editedAt
                })
                .from(venueReviewReplies)
                .where(
                    and(
                        inArray(venueReviewReplies.reviewId, [...input.reviewIds]),
                        isNull(venueReviewReplies.deletedAt)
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
                .select({ id: venueReviewReplies.id })
                .from(venueReviewReplies)
                .where(
                    and(
                        eq(venueReviewReplies.reviewId, input.reviewId),
                        isNotNull(venueReviewReplies.deletedAt),
                        or(
                            eq(venueReviewReplies.moderationState, 'REJECTED'),
                            isNotNull(venueReviewReplies.moderatedById)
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
