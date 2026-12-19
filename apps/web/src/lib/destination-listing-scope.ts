/**
 * @file destination-listing-scope.ts
 * @description Which destination filter a destination page sends when it lists
 * the accommodations or events that belong to it (HOS-3154).
 *
 * Accommodations and events hang from CITIES. A department or a province holds
 * none of its own, so filtering by its exact id lists nothing: its pages ask for
 * its whole subtree with `ancestorId` instead. Every other destination type
 * (country, region, city) keeps the exact `destinationId` filter it always had
 * (owner decision, 19/12/2026: country and region stay as they are).
 */
import { listsDestinationSubtree } from './seo/thin-destination';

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
 * @returns `{ ancestorId }` for a department or a province, `{ destinationId }` otherwise.
 */
export function buildDestinationListingScope({
    destinationId,
    destinationType
}: {
    readonly destinationId: string;
    readonly destinationType: string | null | undefined;
}): DestinationListingScope {
    if (listsDestinationSubtree({ destinationType })) {
        return { ancestorId: destinationId };
    }
    return { destinationId };
}
