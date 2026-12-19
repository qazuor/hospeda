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
import { DESTINATION_TYPE_DEPARTMENT } from './seo/thin-destination';

/** `DestinationTypeEnum.PROVINCE` (hierarchy level 2). */
const DESTINATION_TYPE_PROVINCE = 'PROVINCE' as const;

/** The destination types whose pages list their whole subtree. */
const SUBTREE_LISTING_TYPES: ReadonlySet<string> = new Set([
    DESTINATION_TYPE_DEPARTMENT,
    DESTINATION_TYPE_PROVINCE
]);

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
    if (destinationType && SUBTREE_LISTING_TYPES.has(destinationType)) {
        return { ancestorId: destinationId };
    }
    return { destinationId };
}
