import { type SelfCancellationExpectedStatus, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';

/**
 * Refuses a cancellation confirmed over a status the subscription no longer has: a late payment
 * can reactivate it between the confirmation and the act. Without an expected status it accepts.
 *
 * @param input.expected - The status the person confirmed over, when the caller sent it.
 * @param input.current - The status just read.
 * @throws ServiceError `CANCELLATION_STATUS_CHANGED` with the current status in its details.
 */
export function assertExpectedCancellationStatus(input: {
    readonly expected?: SelfCancellationExpectedStatus;
    readonly current: string;
}): void {
    if (input.expected === undefined || input.expected === input.current) return;
    throw new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'Subscription status changed since it was confirmed',
        { currentStatus: input.current },
        'CANCELLATION_STATUS_CHANGED'
    );
}
