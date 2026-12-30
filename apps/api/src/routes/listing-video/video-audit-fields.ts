/** Audit metadata for all hosted-video decisions. */
export const VIDEO_MODERATION_AUDIT = {
    targetParam: 'assetId',
    effectiveFields: ['moderationState', 'reviewedById', 'reviewedAt', 'rejectionReason']
} as const;
