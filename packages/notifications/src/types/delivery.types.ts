export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'bounced' | 'skipped';

export interface DeliveryResult {
    success: boolean;
    messageId?: string;
    error?: string;
    status: DeliveryStatus;
    skippedReason?: string;
    /**
     * Only on a `failed` result: whether a retry was ACTUALLY queued for it. `false` when
     * there is no retry service, Redis is absent (the queue silently no-ops) or the enqueue
     * threw, so nothing will ever deliver this notification. Absent on every other status.
     */
    retryEnqueued?: boolean;
}
