/**
 * @file venue-promotions-entry.ts
 * @description Where «Mis promociones» of the «Comer y salir» area takes a
 * venue owner (HOS-2770).
 *
 * Venue promotions live inside each venue's editor
 * (`/mi-cuenta/comercio/venue/<id>/editar/promociones/`), not on
 * `/mi-cuenta/promociones/`, which is the ACCOMMODATION promos page and shows a
 * venue owner the accommodation plans upsell. A nav item is a static href, so it
 * points at {@link VENUE_PROMOTIONS_ENTRY_PATH}, a page that only redirects to
 * the target this module resolves.
 *
 * @module lib/venue/venue-promotions-entry
 */

import { PublicationStatusEnum } from '@repo/schemas';
import { LISTING_SECTION_PRESENTATION } from '@/lib/editor/listing-section-presentation';
import { ownerListPath } from '@/lib/listing/owner-list-vertical';
import { VENUE_VERTICAL, type VenueOrExperience } from '@/lib/listing/owner-listings';

export { EXPERIENCE_PROMOTIONS_ENTRY_PATH, VENUE_PROMOTIONS_ENTRY_PATH } from '@/lib/routes';

/** Query parameter and value that make the owner list show the promotions notice. */
export const PROMOTIONS_NOTICE_PARAM = 'aviso';
export const PROMOTIONS_NOTICE_VALUE = 'promociones';

/** What the resolver reads of an owner listing. */
export interface VenuePromotionsListing {
    readonly id: string;
    readonly vertical: VenueOrExperience;
    readonly publicationStatus?: PublicationStatusEnum | string;
}

/**
 * The page «Mis promociones» opens for an owner of `vertical` (HOS-2705 added
 * experiences): the promos section of the editor when the owner has exactly one
 * listing of that vertical, else that vertical's list, where they pick one (with
 * a notice saying so) or create their first. Purged listings offer no editor, so they are not counted.
 *
 * @param input.vertical - The area the entry belongs to.
 * @param input.listings - The owner's listings (any vertical).
 * @returns A `buildUrl` path, without locale or slashes at the ends.
 */
export function resolveListingPromotionsTarget({
    vertical,
    listings
}: {
    readonly vertical: VenueOrExperience;
    readonly listings: readonly VenuePromotionsListing[];
}): string {
    const owned = listings.filter(
        (listing) =>
            listing.vertical === vertical &&
            listing.publicationStatus !== PublicationStatusEnum.PURGED
    );
    const [only] = owned;
    if (only === undefined) {
        return ownerListPath({ vertical });
    }
    if (owned.length > 1) {
        // The list says why it opened and offers each listing's promotions.
        return `${ownerListPath({ vertical })}&${PROMOTIONS_NOTICE_PARAM}=${PROMOTIONS_NOTICE_VALUE}`;
    }
    const slug = LISTING_SECTION_PRESENTATION[vertical].promotions?.slug ?? 'promociones';
    return `mi-cuenta/comercio/${vertical}/${only.id}/editar/${slug}`;
}

/**
 * The page «Mis promociones» opens for a venue owner.
 *
 * @param input.listings - The owner's listings (any vertical).
 * @returns A `buildUrl` path, without locale or slashes at the ends.
 */
export function resolveVenuePromotionsTarget({
    listings
}: {
    readonly listings: readonly VenuePromotionsListing[];
}): string {
    return resolveListingPromotionsTarget({ vertical: VENUE_VERTICAL, listings });
}
