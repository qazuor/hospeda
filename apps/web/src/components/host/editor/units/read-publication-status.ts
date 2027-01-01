/**
 * @file read-publication-status.ts
 * @description Asks whether a complex or hotel is published right now (HOS-55): billing and other
 * tabs change it too, and a request nobody answered may have changed it.
 */

import { accommodationEditApi } from '@/lib/api/endpoints-protected';

/** What is known of the listing right now. */
export type ListingState =
    | { readonly kind: 'read'; readonly status: string }
    /** It was deleted, or it is not of this owner any more. */
    | { readonly kind: 'missing' }
    /** Nobody answered. */
    | { readonly kind: 'unread' };

/**
 * Reads the state of the listing.
 *
 * @param input.accommodationId - The complex or hotel
 */
export async function readListingState({
    accommodationId
}: {
    readonly accommodationId: string;
}): Promise<ListingState> {
    const listing = await accommodationEditApi.getById({ id: accommodationId });
    if (!listing.ok) return { kind: listing.error.status === 404 ? 'missing' : 'unread' };
    const status = listing.data?.publicationStatus;
    return typeof status === 'string' ? { kind: 'read', status } : { kind: 'unread' };
}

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
    const state = await readListingState({ accommodationId });
    return state.kind === 'read' ? state.status : null;
}
