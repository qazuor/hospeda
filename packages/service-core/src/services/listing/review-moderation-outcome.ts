import { ServiceErrorCode } from '@repo/schemas';
import type { ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';

/** The slice of a venue/experience review model the moderation outcome needs. */
export interface ModeratableReviewModel<TReview> {
    applyModeration(
        input: {
            readonly id: string;
            readonly decision: 'APPROVED' | 'REJECTED';
            readonly moderatedById: string;
            readonly reason?: string | null;
        },
        tx?: ServiceContext['tx']
    ): Promise<{ row: TReview; changed: boolean } | null>;
}

/**
 * The single moderation write of a venue or experience review, with its outcome
 * (HOS-3050). It is ONE atomic conditional write and nothing else writes the state:
 * a decision that finds the review already in that state changes nothing (so it cannot
 * revert a decision a concurrent request just made) and reports `transitioned: false`.
 * The owner notice hangs off that flag. The listing rating is recomputed after every
 * decision, as before.
 *
 * @param input.model - The vertical's review model.
 * @param input.review - What to apply: review id, decision, optional reason.
 * @param input.actorId - The moderating admin.
 * @param input.notFoundMessage - Message of the NOT_FOUND error.
 * @param input.listingIdOf - Reads the listing id out of the review row.
 * @param input.recompute - Recomputes the listing's rating.
 * @param input.ctx - Optional service context.
 * @returns The review as it is now and whether this call changed its state.
 */
export async function moderateListingReview<TReview>(input: {
    readonly model: ModeratableReviewModel<TReview>;
    readonly review: {
        readonly id: string;
        readonly decision: 'APPROVED' | 'REJECTED';
        readonly reason?: string;
    };
    readonly actorId: string;
    readonly notFoundMessage: string;
    readonly listingIdOf: (review: TReview) => string;
    readonly recompute: (listingId: string) => Promise<void>;
    readonly ctx?: ServiceContext;
}): Promise<ServiceOutput<{ review: TReview; transitioned: boolean }>> {
    try {
        const outcome = await input.model.applyModeration(
            {
                id: input.review.id,
                decision: input.review.decision,
                moderatedById: input.actorId,
                reason: input.review.reason
            },
            input.ctx?.tx
        );
        if (!outcome) {
            return {
                error: { code: ServiceErrorCode.NOT_FOUND, message: input.notFoundMessage }
            };
        }
        await input.recompute(input.listingIdOf(outcome.row));
        return { data: { review: outcome.row, transitioned: outcome.changed } };
    } catch (err) {
        if (err instanceof ServiceError) {
            return { error: { code: err.code, message: err.message } };
        }
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: err instanceof Error ? err.message : String(err)
            }
        };
    }
}
