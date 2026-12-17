import { MODERATION_PENDING_THRESHOLD, moderateText } from '@repo/content-moderation';
import type { ModerationStatusEnum } from '@repo/schemas';
import { getThresholdForContext } from '../contentModeration/get-threshold-for-context';
import { resolveInitialModerationState } from '../moderation/review-moderation.helpers';

/**
 * The `moderationState` a new venue or experience review is born with (HOS-3116).
 *
 * The same rule accommodation reviews follow: the review publishes at once
 * (`APPROVED`) and the automatic content filter holds it (`PENDING`) only when it
 * scores offensive or could not be evaluated. The text judged is the title and the
 * content together, with the same `review` context and DB-backed threshold as
 * `AccommodationReviewService`. A review with no text has nothing to judge and is
 * not a failed verdict.
 *
 * @param input.entityType - `venue` or `experience`.
 * @param input.title - Optional review title.
 * @param input.content - Optional review body.
 * @returns The initial moderation state.
 */
export async function resolveListingReviewInitialState(input: {
    readonly entityType: 'venue' | 'experience';
    readonly title?: string | null;
    readonly content?: string | null;
}): Promise<ModerationStatusEnum> {
    const reviewText = [input.title, input.content].filter(Boolean).join(' ') || '';
    // No text is not a failed verdict: there is nothing to judge, so neither the filter nor
    // its DB-backed threshold is consulted.
    const [moderationResult, thresholds] = reviewText
        ? await Promise.all([
              moderateText({ text: reviewText, context: 'review' }),
              getThresholdForContext({ context: 'review' })
          ])
        : [{ score: 0, degraded: false }, { pending: MODERATION_PENDING_THRESHOLD }];
    return resolveInitialModerationState({
        entityType: input.entityType,
        verificationLevel: 'semi',
        moderationScore: moderationResult.score,
        pendingThreshold: thresholds.pending,
        degraded: moderationResult.degraded
    });
}
