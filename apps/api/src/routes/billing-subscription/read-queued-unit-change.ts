import { createLogger } from '@repo/logger';
import { type OwnSubscriptionRow, readQueuedUnitSurplus } from '@repo/service-core';
import { getListingAccessPorts } from '../../utils/listing-access/ports';

const logger = createLogger('read-queued-unit-change');

/**
 * Adds to a queued change what it leaves over in units, so the owner can change which ones stay
 * (HOS-55). Only an active card subscription of accommodations can queue a choice again. A failed
 * read leaves the row as it was: the rest of the page must not fall with it.
 *
 * @returns `{ scheduledChange }` to merge into the row, or nothing
 */
export async function readQueuedUnitChange({
    userId,
    row
}: {
    readonly userId: string;
    readonly row: Pick<
        OwnSubscriptionRow,
        'id' | 'vertical' | 'status' | 'paymentMethod' | 'scheduledChange'
    >;
}) {
    const { scheduledChange } = row;
    if (
        row.vertical !== 'accommodation' ||
        row.status !== 'ACTIVE' ||
        row.paymentMethod !== 'CARD' ||
        !scheduledChange?.undoable
    )
        return {};
    try {
        const extra = await readQueuedUnitSurplus(
            { userId, subscriptionId: row.id },
            { limitAfterPlanChange: getListingAccessPorts().limitAfterPlanChange }
        );
        return extra ? { scheduledChange: { ...scheduledChange, ...extra } } : {};
    } catch (error) {
        logger.error({ subscriptionId: row.id, error }, 'Queued unit surplus could not be read');
        return {};
    }
}
