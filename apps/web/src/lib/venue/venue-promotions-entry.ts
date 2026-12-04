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
import {
    isVenueListing,
    VENUE_VERTICAL,
    type VenueOrExperience
} from '@/lib/listing/owner-listings';

export { VENUE_PROMOTIONS_ENTRY_PATH } from '@/lib/routes';

/** What the resolver reads of an owner listing. */
export interface VenuePromotionsListing {
    readonly id: string;
    readonly vertical: VenueOrExperience;
    readonly publicationStatus?: PublicationStatusEnum | string;
}

/**
 * The page «Mis promociones» opens for a venue owner: the promos section of the
 * editor when the owner has exactly one venue, else the venue list, where they
 * pick one (or create their first). Purged venues offer no editor, so they are
 * not counted.
 *
 * @param input.listings - The owner's listings (any vertical).
 * @returns A `buildUrl` path, without locale or slashes at the ends.
 */
export function resolveVenuePromotionsTarget({
    listings
}: {
    readonly listings: readonly VenuePromotionsListing[];
}): string {
    const venues = listings.filter(
        (listing) =>
            isVenueListing(listing) && listing.publicationStatus !== PublicationStatusEnum.PURGED
    );
    const [only] = venues;
    if (venues.length !== 1 || only === undefined) {
        return ownerListPath({ vertical: VENUE_VERTICAL });
    }
    const slug = LISTING_SECTION_PRESENTATION.venue.promotions?.slug ?? 'promociones';
    return `mi-cuenta/comercio/${VENUE_VERTICAL}/${only.id}/editar/${slug}`;
}
