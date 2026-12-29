/**
 * The last word on a photo cap, for a write that already holds the lock of the listing (HOS-55).
 *
 * The route judges the same cap before the transaction, to answer early. Two uploads at once both
 * pass that one, so it cannot be the only one.
 *
 * @module services/media/assert-photo-room
 */
import { isUnlimitedLimit, type LimitKeyEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/**
 * Refuses one more photo when there is no room for it.
 *
 * @param input.limitKey - The cap being judged
 * @param input.used - How many photos count toward it, read under the lock
 * @param input.max - The cap
 * @throws {ServiceError} `LIMIT_REACHED`, with the same details the listing access chain gives
 */
export function assertPhotoRoom({
    limitKey,
    used,
    max
}: {
    readonly limitKey: LimitKeyEnum;
    readonly used: number;
    readonly max: number;
}): void {
    if (isUnlimitedLimit({ value: max }) || used < max) return;
    throw new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Limit reached', {
        limitKey,
        currentCount: used,
        maxAllowed: max
    });
}
