import { randomUUID } from 'node:crypto';
import { accommodations, eq, getDb } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { recalculateCoverage } from '../../../../../packages/verticals/src/publication/coverage-recalculation';
import { apiLogger } from '../logger';
import { getListingPublicationPorts } from './ports';

/** The statuses a complex or hotel may leave because a unit is back in service. */
const MAY_COME_BACK: ReadonlySet<string> = new Set([
    PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
    PublicationStatusEnum.ARCHIVED
]);

/**
 * Shows a complex or hotel again when the repair of one of its units ends (HOS-55). While every
 * unit that fits in the cap is out of service the listing is hidden and keeps its places.
 *
 * Call it after the change was committed: it takes the publication lock, which goes before the
 * listing in the lock order. It never throws, because the repair already ended; the daily
 * reconciler corrects what it could not do.
 *
 * It does nothing when the listing is not hidden, or the owner has no coverage: the recalculation
 * restarts the inactivity clock of every listing of the owner, and there would be nothing to show.
 *
 * @param input.accommodationId - The complex or hotel
 */
export async function recalculateAfterRepair({
    accommodationId
}: {
    readonly accommodationId: string;
}): Promise<void> {
    const vertical = VerticalEnum.ACCOMMODATION;
    try {
        const [listing] = await getDb()
            .select({
                ownerId: accommodations.ownerId,
                publicationStatus: accommodations.publicationStatus
            })
            .from(accommodations)
            .where(eq(accommodations.id, accommodationId));
        if (!listing || !MAY_COME_BACK.has(listing.publicationStatus)) return;
        const ports = getListingPublicationPorts();
        const { covered } = await ports.billing.coverage({ userId: listing.ownerId, vertical });
        if (!covered) return;
        await recalculateCoverage({
            ...ports,
            userId: listing.ownerId,
            vertical,
            correlationId: randomUUID()
        });
    } catch (error) {
        apiLogger.error(
            { error, accommodationId },
            'Coverage recalculation after a unit repair failed'
        );
    }
}
