import type { VenueReview } from '@repo/schemas';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueReviews } from '../../schemas/venue/venue_review.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * VenueReviewModel — DB access for venue reviews (SPEC-239).
 * Mirrors AccommodationReviewModel: extends BaseModelImpl for standard CRUD.
 * Custom relation queries (with user/venue) should be added here as the
 * service layer grows — same pattern as AccommodationReviewModel.findAllWithUser.
 */
export class VenueReviewModel extends BaseModelImpl<VenueReview> {
    protected table = venueReviews;
    public entityName = 'venueReviews';

    protected override readonly validRelationKeys = ['venue', 'user'] as const;

    /**
     * Returns the Drizzle query key for this model.
     * Must match the JS variable name used in the Drizzle schema (camelCase),
     * NOT the SQL table name. Used by findAllWithRelations via db.query[tableName]
     * (BETA-150: returning the snake_case SQL name made every public
     * GET /venue/:id/reviews request 500 with
     * "Invalid table configuration for: venue_reviews").
     */
    protected getTableName(): string {
        return 'venueReviews';
    }

    /**
     * Moves a review into a moderation decision with ONE conditional write and reports
     * whether THIS call changed its state (HOS-3050). The UPDATE (state, moderator,
     * date and reason together) only matches while the state differs from the decision,
     * so of N concurrent decisions on a review each state change is made by exactly one
     * caller, and no caller ever rewrites a state another decision has already set: when
     * the write matches nothing the review is only READ back.
     *
     * @param input.id - The review.
     * @param input.decision - The moderation state to move into.
     * @param input.moderatedById - The moderating admin.
     * @param input.reason - Optional reason.
     * @param tx - Optional transaction client.
     * @returns The review as it is now and whether this call changed it; `null` for a
     *   review that does not exist or is soft-deleted.
     */
    async applyModeration(
        input: {
            readonly id: string;
            readonly decision: 'APPROVED' | 'REJECTED';
            readonly moderatedById: string;
            readonly reason?: string | null;
        },
        tx?: DrizzleClient
    ): Promise<{ row: VenueReview; changed: boolean } | null> {
        const db = this.getClient(tx);
        const [updated] = await db
            .update(venueReviews)
            .set({
                moderationState: input.decision,
                moderatedById: input.moderatedById,
                moderatedAt: new Date(),
                moderationReason: input.reason ?? null
            })
            .where(
                and(
                    eq(venueReviews.id, input.id),
                    isNull(venueReviews.deletedAt),
                    ne(venueReviews.moderationState, input.decision)
                )
            )
            .returning();
        // DRIZZLE-LIMITATION: the inferred select row differs from the Zod VenueReview (reviewerName, isVerified).
        if (updated) return { row: updated as unknown as VenueReview, changed: true };
        const [current] = await db
            .select()
            .from(venueReviews)
            .where(and(eq(venueReviews.id, input.id), isNull(venueReviews.deletedAt)))
            .limit(1);
        // DRIZZLE-LIMITATION: same row-type gap as above.
        return current ? { row: current as unknown as VenueReview, changed: false } : null;
    }
}

/** Singleton instance of VenueReviewModel for use across the application. */
export const venueReviewModel = new VenueReviewModel();
