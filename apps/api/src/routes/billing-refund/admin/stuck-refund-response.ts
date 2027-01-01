import type { StuckRefund as StuckRefundResponse } from '@repo/schemas';
import type { StuckRefund } from '@repo/service-core';

/**
 * One stuck refund as the list and the single read answer it, with its dates as ISO strings.
 *
 * @param refund - The refund the service returned
 * @returns The response item
 */
export function toStuckRefundResponse(refund: StuckRefund): StuckRefundResponse {
    return {
        ...refund,
        createdAt: refund.createdAt.toISOString(),
        oldestUnansweredAt: refund.oldestUnansweredAt?.toISOString() ?? null
    };
}
