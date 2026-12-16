import type { AccommodationReview } from '@repo/schemas';
import type { AnyColumn, SQL } from 'drizzle-orm';
import { and, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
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
    ): Promise<{ readonly averageRating: number; readonly accommodationId: string } | null> {
        const [claimed] = await this.getClient(tx)
            .update(accommodationReviews)
            .set({ ownerNotifiedAt: new Date() })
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
        return claimed ?? null;
    }
}

/** Singleton instance of AccommodationReviewModel for use across the application. */
export const accommodationReviewModel = new AccommodationReviewModel();
