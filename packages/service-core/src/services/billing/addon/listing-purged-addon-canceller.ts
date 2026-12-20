import type { Clock } from '@repo/billing-verticals-contract';
import { getDb } from '@repo/db';
import type { ListingPurgedAddonCanceller } from '../reconciliation/sweep/zero-call-ports';
import { scheduleListingAddonEnd } from './listing-addon-end-schedule';

/**
 * Registers B5's fourth zero-call check: a live add-on on a purged listing gets its end scheduled
 * at the end of its paid period (HOS-2669, D12), never cancelled at once. Idempotent, so the daily
 * pass can call it again for an add-on that is already scheduled.
 *
 * @param ports.clock - The clock the end is dated with
 * @returns The canceller B5 calls
 */
export function createListingPurgedAddonCanceller(ports: {
    readonly clock: Clock;
}): ListingPurgedAddonCanceller {
    return {
        async cancelPurgedListingAddon(input) {
            await getDb().transaction((tx) =>
                scheduleListingAddonEnd({
                    tx,
                    instanceId: input.instanceId,
                    now: ports.clock.now()
                })
            );
        }
    };
}
