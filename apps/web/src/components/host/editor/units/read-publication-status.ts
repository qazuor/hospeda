/**
 * @file read-publication-status.ts
 * @description Asks whether a complex or hotel is published right now (HOS-55): billing and other
 * tabs change it too, and a request nobody answered may have changed it.
 */

import { accommodationEditApi } from '@/lib/api/endpoints-protected';

/**
 * Reads the status of the listing.
 *
 * @param input.accommodationId - The complex or hotel
 * @returns Its publication status, or `null` when it cannot be read
 */
export async function readListingPublicationStatus({
    accommodationId
}: {
    readonly accommodationId: string;
}): Promise<string | null> {
    const listing = await accommodationEditApi.getById({ id: accommodationId });
    const status = listing.ok ? listing.data?.publicationStatus : null;
    return typeof status === 'string' ? status : null;
}
