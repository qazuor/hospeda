import { randomUUID } from 'node:crypto';
import {
    ListingPurgedEventSchema,
    type VerticalsForBilling
} from '@repo/billing-verticals-contract';
import { addonInstances, addonVersions, and, eq, getDb, inArray } from '@repo/db';
import { createLogger } from '@repo/logger';
import { z } from 'zod';
import { type CancelPurgedListingAddonPorts, cancelPurgedListingAddon } from './addon-instance-a6';
import { scheduleListingAddonEnd } from './listing-addon-end-schedule';

const logger = createLogger('listing-purged-addons');
const inputSchema = z.object({ listingId: z.uuid() });

/** Ports shared by the committed push and the A6 act (the fallback of unpaid and lapsed rows). */
export type ListingPurgedAddonsPorts = CancelPurgedListingAddonPorts;

/**
 * Re-reads the listing, then schedules the end of each live recurring add-on belonging to it at
 * the end of its paid period (HOS-2669, owner decision D12). It does NOT cancel: the paid period
 * is honoured, the preapproval is cancelled at its end by S12, and no refund is made.
 *
 * @param input.listingId - The purged listing
 * @param ports - The purge re-read
 * @returns `DISCARDED` while the listing is not purged; otherwise the counts
 */
export async function cancelAddonsOfPurgedListing(
    input: { readonly listingId: string },
    ports: ListingPurgedAddonsPorts
): Promise<
    | { readonly outcome: 'DISCARDED' }
    | {
          readonly examined: number;
          readonly scheduled: number;
          readonly cancelled: number;
          readonly unaffected: number;
          readonly failed: number;
      }
> {
    inputSchema.parse(input);
    if (!(await ports.listingPurged(input)).purged) return { outcome: 'DISCARDED' };
    const rows = await getDb()
        .select({ id: addonInstances.id })
        .from(addonInstances)
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .where(
            and(
                eq(addonInstances.targetId, input.listingId),
                eq(addonVersions.scopeType, 'LISTING'),
                inArray(addonInstances.status, ['ACTIVE', 'PENDING_AUTHORIZATION'])
            )
        )
        .orderBy(addonInstances.id);
    let scheduled = 0;
    let cancelled = 0;
    let unaffected = 0;
    let failed = 0;
    for (const row of rows) {
        try {
            const result = await getDb().transaction((tx) =>
                scheduleListingAddonEnd({ tx, instanceId: row.id, now: ports.clock.now() })
            );
            if (result.outcome === 'SCHEDULED' || result.outcome === 'ALREADY_SCHEDULED')
                scheduled++;
            else if (result.outcome === 'NOT_SCHEDULABLE') {
                // A purge is permanent, so a row with no paid period to honour (unpaid, in grace,
                // paused, suspended) is cancelled at once, as A6 always did: leaving it alive
                // would keep a chargeable preapproval on a listing that is gone.
                await cancelPurgedListingAddon(
                    { instanceId: row.id, correlationId: randomUUID() },
                    ports
                );
                cancelled++;
            } else unaffected++;
        } catch (error) {
            failed++;
            logger.error(
                { error, instanceId: row.id, listingId: input.listingId },
                'Scheduling the end of a purged listing add-on failed'
            );
        }
    }
    return { examined: rows.length, scheduled, cancelled, unaffected, failed };
}

/** Subscribe to committed listing purges; listener failures never break the publisher. */
export function subscribeListingPurgedAddons(
    source: Pick<VerticalsForBilling, 'onListingPurged'>,
    ports: ListingPurgedAddonsPorts
): () => void {
    return source.onListingPurged(async (event) => {
        try {
            const { listingId } = ListingPurgedEventSchema.parse(event);
            await cancelAddonsOfPurgedListing({ listingId }, ports);
        } catch (error) {
            logger.error({ error }, 'Listing purged addon listener failed');
        }
    });
}
