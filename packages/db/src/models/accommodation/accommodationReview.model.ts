import type { AccommodationReview, ModerationStatusEnum } from '@repo/schemas';
import type { AnyColumn, SQL } from 'drizzle-orm';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { withTransaction } from '../../client.ts';
import { accommodationReviews } from '../../schemas/accommodation/accommodation_review.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { buildWhereClause } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/**
 * Type for accommodation review with user and accommodation relations
 */
type AccommodationReviewWithRelations = AccommodationReview & {
    user?: { id: string; firstName?: string; lastName?: string; email: string };
    accommodation?: { id: string; name: string; slug: string };
};

/**
 * Model for accommodation reviews. Use for all DB access related to accommodation reviews.
 * Inherits CRUD and paginated methods from BaseModel.
 */
export class AccommodationReviewModel extends BaseModelImpl<AccommodationReview> {
    protected table = accommodationReviews;
    public entityName = 'accommodationReviews';

    protected override readonly validRelationKeys = ['accommodation', 'user'] as const;

    protected getTableName(): string {
        return 'accommodationReviews';
    }

    /**
     * Finds accommodation reviews with user information included.
     * @param where - The filter object to apply
     * @param options - Optional pagination parameters
     * @param tx - Optional transaction client
     * @param additionalConditions - Extra SQL filters applied to both item and count queries
     * @returns Promise resolving to reviews with user data
     */
    async findAllWithUser(
        where: Record<string, unknown>,
        options?: { page?: number; pageSize?: number },
        tx?: DrizzleClient,
        additionalConditions?: SQL[]
    ): Promise<{
        items: AccommodationReviewWithRelations[];
        total: number;
    }> {
        const db = this.getClient(tx);
        const safeWhere = where ?? {};
        const page = options?.page;
        const pageSize = options?.pageSize;
        const isPaginated = page !== undefined && pageSize !== undefined;
        const logContext = { where: safeWhere, page, pageSize };

        try {
            const whereClause = buildWhereClause(safeWhere, this.table);
            const combinedWhere = additionalConditions?.length
                ? and(whereClause, ...additionalConditions)
                : whereClause;

            if (isPaginated) {
                const offset = (page - 1) * pageSize;
                const [items, total] = await Promise.all([
                    db.query.accommodationReviews.findMany({
                        where: combinedWhere,
                        with: { user: true, accommodation: true },
                        // Without an explicit order, pages and "newest" results depend on the database plan.
                        orderBy: (
                            reviews: { createdAt: AnyColumn; id: AnyColumn },
                            { desc }: { desc: (column: AnyColumn) => SQL }
                        ) => [desc(reviews.createdAt), desc(reviews.id)],
                        limit: pageSize,
                        offset: offset
                    }),
                    this.count(safeWhere, { tx, additionalConditions })
                ]);

                const result = {
                    // DRIZZLE-LIMITATION: findMany with `with: { user, accommodation }` returns Drizzle's nested relation shape; AccommodationReviewWithRelations from @repo/schemas uses domain-typed relations.
                    items: items as unknown as AccommodationReviewWithRelations[],
                    total
                };
                try {
                    logQuery(this.entityName, 'findAllWithUser', logContext, result);
                } catch {}
                return result;
            }

            const items = await db.query.accommodationReviews.findMany({
                where: combinedWhere,
                with: { user: true, accommodation: true },
                // Without an explicit order, pages and "newest" results depend on the database plan.
                orderBy: (
                    reviews: { createdAt: AnyColumn; id: AnyColumn },
                    { desc }: { desc: (column: AnyColumn) => SQL }
                ) => [desc(reviews.createdAt), desc(reviews.id)]
            });

            const result = {
                // DRIZZLE-LIMITATION: findMany with `with: { user, accommodation }` returns Drizzle's nested relation shape; AccommodationReviewWithRelations from @repo/schemas uses domain-typed relations.
                items: items as unknown as AccommodationReviewWithRelations[],
                total: items.length
            };
            try {
                logQuery(this.entityName, 'findAllWithUser', { where: safeWhere }, result);
            } catch {}
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError(this.entityName, 'findAllWithUser', logContext, err);
            } catch {}
            throw new DbError(this.entityName, 'findAllWithUser', logContext, err.message);
        }
    }

    /**
     * Writes a moderation decision and reports whether THIS call changed the review's
     * state (HOS-4137).
     *
     * With `expectedState` it is ONE conditional write: it only matches while the review
     * still is in the state the caller saw and differs from the decision. So of N
     * concurrent decisions taken over the same state exactly one writes; for the others
     * the review is only READ back.
     *
     * Without it the last decision always applies: reason, moderator and date are written
     * even when the review already was in the decided state (`changed: false`). The row is
     * locked first, so `changed` compares against the state this write replaces.
     *
     * @param input.id - The review.
     * @param input.decision - The moderation state to move into.
     * @param input.moderatedById - The moderating admin.
     * @param input.reason - Optional reason.
     * @param input.expectedState - Optional state the review must still be in.
     * @param tx - Optional transaction client.
     * @returns The review as it is now and whether this call changed its state; `null` for a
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
    ): Promise<{ row: AccommodationReview; changed: boolean } | null> {
        const decided = {
            moderationState: input.decision,
            moderatedById: input.moderatedById,
            moderatedAt: new Date(),
            moderationReason: input.reason ?? null
        };
        const live = and(
            eq(accommodationReviews.id, input.id),
            isNull(accommodationReviews.deletedAt)
        );

        if (input.expectedState === undefined) {
            return withTransaction(async (client) => {
                const [previous] = await client
                    .select({ moderationState: accommodationReviews.moderationState })
                    .from(accommodationReviews)
                    .where(live)
                    .for('update');
                if (!previous) return null;
                const [row] = await client
                    .update(accommodationReviews)
                    .set(decided)
                    .where(live)
                    .returning();
                if (!row) return null;
                return {
                    // DRIZZLE-LIMITATION: same row-type gap as below.
                    row: row as unknown as AccommodationReview,
                    changed: previous.moderationState !== input.decision
                };
            }, tx);
        }

        const db = this.getClient(tx);
        const [updated] = await db
            .update(accommodationReviews)
            .set(decided)
            .where(
                and(
                    live,
                    ne(accommodationReviews.moderationState, input.decision),
                    eq(accommodationReviews.moderationState, input.expectedState)
                )
            )
            .returning();
        // DRIZZLE-LIMITATION: the inferred select row differs from the Zod AccommodationReview (branded ids, enums).
        if (updated) return { row: updated as unknown as AccommodationReview, changed: true };
        const [current] = await db.select().from(accommodationReviews).where(live).limit(1);
        // DRIZZLE-LIMITATION: same row-type gap as above.
        return current ? { row: current as unknown as AccommodationReview, changed: false } : null;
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
        readonly accommodationId: string;
        readonly claimedAt: Date;
    } | null> {
        const claimedAt = new Date();
        const [claimed] = await this.getClient(tx)
            .update(accommodationReviews)
            .set({ ownerNotifiedAt: claimedAt })
            .where(
                and(
                    eq(accommodationReviews.id, input.id),
                    isNull(accommodationReviews.deletedAt),
                    isNull(accommodationReviews.ownerNotifiedAt),
                    eq(accommodationReviews.moderationState, 'APPROVED'),
                    eq(accommodationReviews.lifecycleState, 'ACTIVE')
                )
            )
            .returning({
                averageRating: accommodationReviews.averageRating,
                accommodationId: accommodationReviews.accommodationId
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
            .update(accommodationReviews)
            .set({ ownerNotifiedAt: null })
            .where(
                and(
                    eq(accommodationReviews.id, input.id),
                    eq(accommodationReviews.ownerNotifiedAt, input.claimedAt)
                )
            )
            .returning({ id: accommodationReviews.id });
        return released.length > 0;
    }
}

/** Singleton instance of AccommodationReviewModel for use across the application. */
export const accommodationReviewModel = new AccommodationReviewModel();
