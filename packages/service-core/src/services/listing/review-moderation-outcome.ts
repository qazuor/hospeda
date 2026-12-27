import {
    MODERATION_ALREADY_RESOLVED_REASON,
    type ModerationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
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
            readonly expectedState?: `${ModerationStatusEnum}`;
        },
        tx?: ServiceContext['tx']
    ): Promise<{ row: TReview; changed: boolean } | null>;
}

/**
 * The single moderation write of a venue or experience review, with its outcome
 * (HOS-3050). It is ONE atomic conditional write and nothing else writes the state:
 * a decision that finds the review already in that state changes nothing (so it cannot
 * revert a decision a concurrent request just made) and reports `transitioned: false`.
 * The owner notice hangs off that flag, and the listing rating is recomputed only when it
 * is `true`.
 *
 * With `review.expectedState`, a review this call did not change is a conflict instead:
 * `ALREADY_EXISTS` with reason `MODERATION_ALREADY_RESOLVED` and `details.currentState`
 * (HOS-4136). The model owns the comparison, inside the conditional write: a model that
 * ignores `expectedState` only reports the conflict of a repeated decision.
 *
 * @param input.model - The vertical's review model.
 * @param input.review - What to apply: review id, decision, optional reason and expected state.
 * @param input.actorId - The moderating admin.
 * @param input.notFoundMessage - Message of the NOT_FOUND error.
 * @param input.listingIdOf - Reads the listing id out of the review row.
 * @param input.recompute - Recomputes the listing's rating.
 * @param input.ctx - Optional service context.
 * @returns The review as it is now and whether this call changed its state.
 */
export async function moderateListingReview<
    TReview extends { readonly moderationState: `${ModerationStatusEnum}` }
>(input: {
    readonly model: ModeratableReviewModel<TReview>;
    readonly review: {
        readonly id: string;
        readonly decision: 'APPROVED' | 'REJECTED';
        readonly reason?: string;
        /** The state the caller saw; when the review left it, the decision is a conflict. */
        readonly expectedState?: `${ModerationStatusEnum}`;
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
                reason: input.review.reason,
                expectedState: input.review.expectedState
            },
            input.ctx?.tx
        );
        if (!outcome) {
            return {
                error: { code: ServiceErrorCode.NOT_FOUND, message: input.notFoundMessage }
            };
        }
        const { row: review, changed } = outcome;
        if (!changed) {
            if (input.review.expectedState !== undefined) {
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'Moderation already resolved',
                    { currentState: review.moderationState },
                    MODERATION_ALREADY_RESOLVED_REASON
                );
            }
            return { data: { review, transitioned: false } };
        }
        await input.recompute(input.listingIdOf(review));
        return { data: { review, transitioned: true } };
    } catch (err) {
        if (err instanceof ServiceError) {
            return {
                error: {
                    code: err.code,
                    message: err.message,
                    details: err.details,
                    reason: err.reason
                }
            };
        }
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: err instanceof Error ? err.message : String(err)
            }
        };
    }
}
