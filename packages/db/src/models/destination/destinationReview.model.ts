import type { DestinationReview, ModerationStatusEnum } from '@repo/schemas';
import { type AnyColumn, and, eq, isNull, ne, type SQL } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { withTransaction } from '../../client.ts';
import { destinationReviews } from '../../schemas/destination/destination_review.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { buildWhereClause } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/**
 * Type for destination review with user and destination relations
 */
type DestinationReviewWithRelations = DestinationReview & {
    user?: { id: string; firstName?: string; lastName?: string; email: string };
    destination?: { id: string; name: string; slug: string };
};

export class DestinationReviewModel extends BaseModelImpl<DestinationReview> {
    protected table = destinationReviews;
    public entityName = 'destinationReviews';

    protected override readonly validRelationKeys = ['destination', 'user'] as const;

    protected getTableName(): string {
        return 'destinationReviews';
    }

    /**
     * Finds destination reviews with user information included.
     * @param where - The filter object to apply
     * @param options - Optional pagination parameters
     * @param tx - Optional transaction client
     * @returns Promise resolving to reviews with user data
     */
    async findAllWithUser(
        where: Record<string, unknown>,
        options?: { page?: number; pageSize?: number },
        tx?: DrizzleClient
    ): Promise<{
        items: DestinationReviewWithRelations[];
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

            if (isPaginated) {
                const offset = (page - 1) * pageSize;
                const [items, total] = await Promise.all([
                    db.query.destinationReviews.findMany({
                        where: whereClause,
                        with: { user: true, destination: true },
                        // Without an explicit order, pages and "newest" results depend on the database plan.
                        orderBy: (
                            reviews: { createdAt: AnyColumn; id: AnyColumn },
                            { desc }: { desc: (column: AnyColumn) => SQL }
                        ) => [desc(reviews.createdAt), desc(reviews.id)],
                        limit: pageSize,
                        offset: offset
                    }),
                    this.count(safeWhere, { tx })
                ]);

                const result = {
                    // DRIZZLE-LIMITATION: findMany with `with: { user, destination }` returns Drizzle's nested relation shape; DestinationReviewWithRelations from @repo/schemas uses domain-typed relations.
                    items: items as unknown as DestinationReviewWithRelations[],
                    total
                };
                try {
                    logQuery(this.entityName, 'findAllWithUser', logContext, result);
                } catch {}
                return result;
            }

            const items = await db.query.destinationReviews.findMany({
                where: whereClause,
                with: { user: true, destination: true },
                // Without an explicit order, pages and "newest" results depend on the database plan.
                orderBy: (
                    reviews: { createdAt: AnyColumn; id: AnyColumn },
                    { desc }: { desc: (column: AnyColumn) => SQL }
                ) => [desc(reviews.createdAt), desc(reviews.id)]
            });

            const result = {
                // DRIZZLE-LIMITATION: findMany with `with: { user, destination }` returns Drizzle's nested relation shape; DestinationReviewWithRelations from @repo/schemas uses domain-typed relations.
                items: items as unknown as DestinationReviewWithRelations[],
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
     * state (HOS-4141).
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
    ): Promise<{ row: DestinationReview; changed: boolean } | null> {
        const decided = {
            moderationState: input.decision,
            moderatedById: input.moderatedById,
            moderatedAt: new Date(),
            moderationReason: input.reason ?? null
        };
        const live = and(eq(destinationReviews.id, input.id), isNull(destinationReviews.deletedAt));

        if (input.expectedState === undefined) {
            return withTransaction(async (client) => {
                const [previous] = await client
                    .select({ moderationState: destinationReviews.moderationState })
                    .from(destinationReviews)
                    .where(live)
                    .for('update');
                if (!previous) return null;
                const [row] = await client
                    .update(destinationReviews)
                    .set(decided)
                    .where(live)
                    .returning();
                if (!row) return null;
                return {
                    // DRIZZLE-LIMITATION: same row-type gap as below.
                    row: row as unknown as DestinationReview,
                    changed: previous.moderationState !== input.decision
                };
            }, tx);
        }

        const db = this.getClient(tx);
        const [updated] = await db
            .update(destinationReviews)
            .set(decided)
            .where(
                and(
                    live,
                    ne(destinationReviews.moderationState, input.decision),
                    eq(destinationReviews.moderationState, input.expectedState)
                )
            )
            .returning();
        // DRIZZLE-LIMITATION: the inferred select row differs from the Zod DestinationReview (branded ids, enums).
        if (updated) return { row: updated as unknown as DestinationReview, changed: true };
        const [current] = await db.select().from(destinationReviews).where(live).limit(1);
        // DRIZZLE-LIMITATION: same row-type gap as above.
        return current ? { row: current as unknown as DestinationReview, changed: false } : null;
    }
}

/** Singleton instance of DestinationReviewModel for use across the application. */
export const destinationReviewModel = new DestinationReviewModel();
