import { randomUUID } from 'node:crypto';
import { getDb } from '@repo/db';
import type { ListingPurgedAddonCanceller } from '../reconciliation/sweep/zero-call-ports';
import { type CancelPurgedListingAddonPorts, cancelPurgedListingAddon } from './addon-instance-a6';
import { scheduleListingAddonEnd } from './listing-addon-end-schedule';

/**
 * Registers B5's fourth zero-call check for a live add-on on a purged listing (HOS-2669, D12).
 * A recurring add-on in a paid period gets its end scheduled on that period and is never
 * cancelled at once. A row with no paid period to honour (unpaid, in grace, paused, suspended)
 * keeps the immediate A6 cancellation, because a purge is permanent and no chargeable complement
 * may stay alive on it. Both are idempotent, so the daily pass can repeat them. Any failure
 * propagates, so the sweep records the `ADDON_SIN_APAGAR` divergence instead of counting the row
 * as resolved.
 *
 * @param ports - The A6 ports (its clock dates the scheduled end)
 * @returns The canceller B5 calls
 */
export function createListingPurgedAddonCanceller(
    ports: CancelPurgedListingAddonPorts
): ListingPurgedAddonCanceller {
    return {
        async cancelPurgedListingAddon(input) {
            const result = await getDb().transaction((tx) =>
                scheduleListingAddonEnd({
                    tx,
                    instanceId: input.instanceId,
                    now: ports.clock.now()
                })
            );
            if (result.outcome === 'NOT_SCHEDULABLE')
                await cancelPurgedListingAddon(
                    {
                        instanceId: input.instanceId,
                        correlationId: input.correlationId || randomUUID()
                    },
                    ports
                );
        }
    };
}
