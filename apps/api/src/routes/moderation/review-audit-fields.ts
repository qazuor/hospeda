/** Fields written together by a review moderation transition. */
export const REVIEW_MODERATION_FIELDS = [
    'moderationState',
    'moderatedById',
    'moderatedAt',
    'moderationReason'
] as const;

/**
 * Fields written when an accommodation or destination review gets the decision it already
 * had, without `expectedState`: those models save the new moderator, date and reason again.
 */
export const REVIEW_REDECISION_FIELDS = [
    'moderatedById',
    'moderatedAt',
    'moderationReason'
] as const;
