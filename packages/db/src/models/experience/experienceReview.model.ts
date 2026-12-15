import type { ExperienceReview } from '@repo/schemas';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { experienceReviews } from '../../schemas/experience/experience_review.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * ExperienceReviewModel — DB access for experience reviews (SPEC-240).
 * Mirrors VenueReviewModel: extends BaseModelImpl for standard CRUD.
 * Custom relation queries (with user/experience) should be added here as the
 * service layer grows — same pattern as VenueReviewModel.
 */
export class ExperienceReviewModel extends BaseModelImpl<ExperienceReview> {
    protected table = experienceReviews;
    public entityName = 'experienceReviews';

    protected override readonly validRelationKeys = ['experience', 'user'] as const;

    /**
     * Returns the Drizzle query key for this model.
     * Must match the JS variable name used in the Drizzle schema (camelCase),
     * NOT the SQL table name. Used by findAllWithRelations via db.query[tableName]
     * (same defect class as BETA-150 on venue reviews — the snake_case SQL
     * name is not a valid db.query key and throws "Invalid table configuration").
     */
    protected getTableName(): string {
        return 'experienceReviews';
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
            .update(experienceReviews)
            .set({
                moderationState: input.decision,
                moderatedById: input.moderatedById,
                moderatedAt: new Date(),
                moderationReason: input.reason ?? null
            })
            .where(
                and(
                    eq(experienceReviews.id, input.id),
                    isNull(experienceReviews.deletedAt),
                    ne(experienceReviews.moderationState, input.decision)
                )
            )
            .returning({ id: experienceReviews.id });
        return rows.length > 0;
    }
}

/** Singleton instance of ExperienceReviewModel for use across the application. */
export const experienceReviewModel = new ExperienceReviewModel();
