/** Persisted run lifecycle states, including the review workflow. */
export enum NewsletterScheduleRunStatusEnum {
    CLAIMED = 'claimed',
    GENERATED = 'generated',
    PENDING_REVIEW = 'pending_review',
    SENT = 'sent',
    SKIPPED_EMPTY = 'skipped_empty',
    SKIPPED_MANUAL = 'skipped_manual',
    SKIPPED_PAUSED = 'skipped_paused',
    MISSED = 'missed',
    CANCELLED = 'cancelled',
    EXPIRED = 'expired',
    FAILED = 'failed'
}
