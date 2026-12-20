import { listingContractModel } from '@repo/db';
import { PublicationStatusEnum } from '@repo/schemas';
import type { ListingOutOfServicePort } from '@repo/service-core';

/**
 * The publication states in which a listing no longer needs its per-listing add-ons (HOS-2669,
 * owner decision D12): archived (by the owner, by support or by inactivity), unpublished by
 * billing (coverage lost) and purged.
 */
const OUT_OF_SERVICE: ReadonlySet<string> = new Set([
    PublicationStatusEnum.ARCHIVED,
    PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
    PublicationStatusEnum.PURGED
]);

/**
 * Whether a listing is out of service. A listing with no row (deleted) is out of service.
 * The row is read on every call, never cached: restoring the listing must take the scheduled end
 * back on the next pass.
 *
 * @param input.listingId - The listing id
 * @returns `{ outOfService }`
 */
export const listingOutOfService: ListingOutOfServicePort = async ({ listingId }) => {
    const rows = await listingContractModel.findListingsById({ listingId });
    const [row] = rows;
    return { outOfService: row === undefined || OUT_OF_SERVICE.has(row.publicationStatus) };
};
