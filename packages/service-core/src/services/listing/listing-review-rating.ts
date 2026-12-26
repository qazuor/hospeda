import type { DrizzleClient } from '@repo/db';
import { createLogger } from '@repo/logger';
import { ModerationStatusEnum } from '@repo/schemas';
import type { ServiceContext, ServiceOutput } from '../../types';
import {
    type RevalidatableListing,
    scheduleListingMediaRevalidation
} from './listing-revalidation.js';

const ratingLogger = createLogger('listing-review-rating');

/** One review's rating as `recomputeRating` consumes it: its dimensions plus its average. */
export type ListingRatingRow = Partial<Record<string, number | null>> & {
    readonly averageRating?: number | null;
};

/** Flattens a raw review row into its dimensions plus its stored average. */
function toListingRatingRow(raw: Record<string, unknown>): ListingRatingRow {
    const rating = (raw.rating ?? {}) as Record<string, number | null | undefined>;
    return { ...rating, averageRating: Number(raw.averageRating ?? 0) };
}

/**
 * Recomputes a venue's or experience's denormalized rating from its APPROVED reviews and
 * purges the public page (HOS-3116). Shared by `VenueReviewService` and
 * `ExperienceReviewService`, which call it after create, moderation, delete and restore.
 *
 * The public page shows the rating and the review list, so a change in either purges it,
 * as accommodation does on every review write. Best-effort: a rating or purge failure never
 * rolls back the review write.
 *
 * @param input.entityType - `venue` or `experience`.
 * @param input.listingId - The listing to refresh.
 * @param input.listingKey - The review column that points at the listing.
 * @param input.model - The vertical's review model (only `findAllRows` is used).
 * @param input.service - The vertical's listing service (only `recomputeRating` is used).
 * @param input.ctx - Service context (carries the active transaction).
 */
export async function recomputeListingReviewRating(input: {
    readonly entityType: 'venue' | 'experience';
    readonly listingId: string;
    readonly listingKey: 'venueId' | 'experienceId';
    readonly model: {
        findAllRows(options: {
            where: Record<string, unknown>;
            maxRows: number;
            tx?: DrizzleClient;
        }): Promise<readonly object[]>;
    };
    readonly service: {
        recomputeRating(
            listingId: string,
            rows: readonly ListingRatingRow[],
            tx?: DrizzleClient
        ): Promise<ServiceOutput<RevalidatableListing | null>>;
    };
    readonly ctx: ServiceContext;
}): Promise<void> {
    const recompute = async (tx?: DrizzleClient) => {
        const items = await input.model.findAllRows({
            where: {
                [input.listingKey]: input.listingId,
                moderationState: ModerationStatusEnum.APPROVED,
                deletedAt: null
            },
            maxRows: 10000,
            tx
        });
        const rows = items.map((item) => toListingRatingRow(item as Record<string, unknown>));
        const recomputed = await input.service.recomputeRating(input.listingId, rows, tx);
        if (recomputed.error) throw recomputed.error;
        return recomputed.data;
    };

    try {
        // A SQL error aborts the current transaction. Isolate the aggregate so
        // PostgreSQL can still commit the review in the outer transaction.
        const listing = input.ctx.tx
            ? await input.ctx.tx.transaction(recompute)
            : await recompute();
        if (listing) {
            await scheduleListingMediaRevalidation({
                entityType: input.entityType,
                listing
            });
        }
    } catch (error) {
        // Swallow recompute errors to prevent a rating-update failure from
        // rolling back the review write (best-effort denormalization).
        ratingLogger.error(
            { entityType: input.entityType, listingId: input.listingId, error },
            'Failed to refresh listing review rating'
        );
    }
}
