import type { ExperienceReview, ModerationStatusEnum } from '@repo/schemas';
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
     * Moves a review into a moderation decision with ONE conditional write and reports
     * whether THIS call changed its state (HOS-3050). The UPDATE (state, moderator,
     * date and reason together) only matches while the state differs from the decision,
     * so of N concurrent decisions on a review each state change is made by exactly one
     * caller, and no caller ever rewrites a state another decision has already set: when
     * the write matches nothing the review is only READ back. With `expectedState` it also
     * has to be in the state the caller saw, so of two OPPOSITE decisions taken over the
     * same card the second one changes nothing.
     *
     * @param input.id - The review.
     * @param input.decision - The moderation state to move into.
     * @param input.moderatedById - The moderating admin.
     * @param input.reason - Optional reason.
     * @param input.expectedState - Optional state the review must still be in.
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
            readonly expectedState?: `${ModerationStatusEnum}`;
        },
        tx?: DrizzleClient
    ): Promise<{ row: ExperienceReview; changed: boolean } | null> {
        const db = this.getClient(tx);
        const [updated] = await db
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
                    ne(experienceReviews.moderationState, input.decision),
                    input.expectedState === undefined
                        ? undefined
                        : eq(experienceReviews.moderationState, input.expectedState)
                )
            )
            .returning();
        // DRIZZLE-LIMITATION: the inferred select row differs from the Zod ExperienceReview (reviewerName, isVerified).
        if (updated) return { row: updated as unknown as ExperienceReview, changed: true };
        const [current] = await db
            .select()
            .from(experienceReviews)
            .where(and(eq(experienceReviews.id, input.id), isNull(experienceReviews.deletedAt)))
            .limit(1);
        // DRIZZLE-LIMITATION: same row-type gap as above.
        return current ? { row: current as unknown as ExperienceReview, changed: false } : null;
    }

    /**
     * Claims the one owner notice of a review (HOS-3116) with ONE conditional write:
     * `owner_notified_at` moves from NULL to now only for a live, APPROVED, ACTIVE
     * review, so of N callers (the create path, an admin approval, two concurrent
     * approvals) exactly one gets `true` and a review is announced once for life,
     * whatever its moderation state does afterwards.
     *
     * @param input.id - The review.
     * @param tx - Optional transaction client.
     * @returns The review's `averageRating` when THIS call claimed the notice, `null`
     *   when it was already claimed, is not public, or does not exist.
     */
    async claimOwnerNotice(
        input: { readonly id: string },
        tx?: DrizzleClient
    ): Promise<{
        readonly averageRating: number;
        readonly experienceId: string;
        readonly claimedAt: Date;
    } | null> {
        const claimedAt = new Date();
        const [claimed] = await this.getClient(tx)
            .update(experienceReviews)
            .set({ ownerNotifiedAt: claimedAt })
            .where(
                and(
                    eq(experienceReviews.id, input.id),
                    isNull(experienceReviews.deletedAt),
                    isNull(experienceReviews.ownerNotifiedAt),
                    eq(experienceReviews.moderationState, 'APPROVED'),
                    eq(experienceReviews.lifecycleState, 'ACTIVE')
                )
            )
            .returning({
                averageRating: experienceReviews.averageRating,
                experienceId: experienceReviews.experienceId
            });
        return claimed ? { ...claimed, claimedAt } : null;
    }

    /**
     * Gives the owner notice back (HOS-3116): `owner_notified_at` returns to NULL, but
     * ONLY while it still holds the value `claimOwnerNotice` wrote. Used when the send
     * is KNOWN not to have been delivered, so a later approval can announce the review.
     * A thrown error or a timeout must NOT release it (the mail may have gone out).
     *
     * @param input.id - The review.
     * @param input.claimedAt - The `claimedAt` that `claimOwnerNotice` returned.
     * @param tx - Optional transaction client.
     * @returns `true` when this call released the claim.
     */
    async releaseOwnerNotice(
        input: { readonly id: string; readonly claimedAt: Date },
        tx?: DrizzleClient
    ): Promise<boolean> {
        const released = await this.getClient(tx)
            .update(experienceReviews)
            .set({ ownerNotifiedAt: null })
            .where(
                and(
                    eq(experienceReviews.id, input.id),
                    eq(experienceReviews.ownerNotifiedAt, input.claimedAt)
                )
            )
            .returning({ id: experienceReviews.id });
        return released.length > 0;
    }
}

/** Singleton instance of ExperienceReviewModel for use across the application. */
export const experienceReviewModel = new ExperienceReviewModel();
