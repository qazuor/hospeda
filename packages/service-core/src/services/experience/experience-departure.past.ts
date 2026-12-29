/**
 * A departure whose start is not in the future is history (HOS-1040, owner
 * decision): it cannot be cancelled, moved or resized, and its reservations
 * keep their status. Deleting it (soft) stays allowed.
 *
 * @module experience/departure-past
 */
import { EXPERIENCE_RESERVATION_REASONS, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** Whether the outing already started. `now` must be taken after the row lock. */
export function hasStarted({ startsAt, now }: { startsAt: Date; now: Date }): boolean {
    return startsAt.getTime() <= now.getTime();
}

/**
 * Refuses a write that would rewrite a departure that already started.
 *
 * @throws {ServiceError} 409 with reason `DEPARTURE_STARTED`.
 */
export function refuseStarted(): never {
    const reason = EXPERIENCE_RESERVATION_REASONS.DEPARTURE_STARTED;
    throw new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'The departure already started and can no longer be cancelled or changed',
        { reason },
        reason
    );
}
