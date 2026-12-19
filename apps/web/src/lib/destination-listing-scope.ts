/**
 * @file destination-listing-scope.ts
 * @description Which destination filter a destination page sends when it lists
 * the accommodations or events that belong to it (HOS-3154).
 *
 * Accommodations and events hang from CITIES. A department holds none of its
 * own, so filtering by its exact id lists nothing: its pages ask for its whole
 * subtree with `ancestorId` instead. Every other destination type keeps the
 * exact `destinationId` filter it always had.
 */
import { DESTINATION_TYPE_DEPARTMENT } from './seo/thin-destination';

/**
 * The destination filter for a list read: exactly one of `destinationId`
 * (rows of that destination) or `ancestorId` (rows of its whole subtree).
 */
export type DestinationListingScope =
    | { readonly destinationId: string; readonly ancestorId?: undefined }
    | { readonly ancestorId: string; readonly destinationId?: undefined };

/**
 * Resolves the destination filter a destination page lists its accommodations
 * and events with.
 *
 * @param params - `destinationId`: the page's destination UUID;
 *   `destinationType`: its type as the API returned it.
 * @returns `{ ancestorId }` for a department, `{ destinationId }` otherwise.
 */
export function buildDestinationListingScope({
    destinationId,
    destinationType
}: {
    readonly destinationId: string;
    readonly destinationType: string | null | undefined;
}): DestinationListingScope {
    if (destinationType === DESTINATION_TYPE_DEPARTMENT) {
        return { ancestorId: destinationId };
    }
    return { destinationId };
}
