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
     * Atomically moves a review into a moderation decision and reports whether THIS
     * call changed its state (HOS-3050). The write is conditioned on the state
     * differing from the decision, so of N concurrent identical decisions exactly one
     * gets `true`: the caller that owns the transition owns its side effects (the
     * owner notice). A review that is deleted or already in that state yields `false`.
     *
     * @param input.id - The review.
     * @param input.decision - The moderation state to move into.
     * @param input.moderatedById - The moderating admin.
     * @param input.reason - Optional reason.
     * @param tx - Optional transaction client.
     * @returns `true` only for the call that performed the state change.
     */
    async claimModeration(
        input: {
            readonly id: string;
            readonly decision: 'APPROVED' | 'REJECTED';
            readonly moderatedById: string;
            readonly reason?: string | null;
        },
        tx?: DrizzleClient
    ): Promise<boolean> {
        const rows = await this.getClient(tx)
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
            .returning({ id: venueReviews.id });
        return rows.length > 0;
    }
}

/** Singleton instance of VenueReviewModel for use across the application. */
export const venueReviewModel = new VenueReviewModel();
