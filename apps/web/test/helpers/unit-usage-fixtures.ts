/** Listing-notices items of complexes, hotels and common listings, for the plan offers (HOS-55). */
import type { ListingNoticesItem, ListingNoticesUnits } from '@repo/schemas';

const base = {
    listingId: '123e4567-e89b-42d3-a456-426614174099',
    recurringListingAddons: 0,
    recurringListingAddonItems: [],
    notices: []
};

/** A complex or hotel, published and with every unit published unless said otherwise. */
export function unitListing({
    name = 'Cabañas del Río',
    publicationStatus = 'PUBLISHED',
    loaded,
    underCap = loaded,
    family = 'COMPLEX',
    unitNoun = family === 'HOTEL' ? 'ROOM' : 'CABIN'
}: {
    readonly name?: string;
    readonly publicationStatus?: string;
    readonly loaded: number;
    readonly underCap?: number;
    readonly family?: ListingNoticesUnits['family'];
    readonly unitNoun?: ListingNoticesUnits['unitNoun'];
}): ListingNoticesItem {
    return {
        ...base,
        name,
        publicationStatus: publicationStatus as ListingNoticesItem['publicationStatus'],
        units: { family, unitNoun, loaded, underCap }
    };
}

/** A common listing: the read says nothing about units. */
export function commonListing({
    publicationStatus = 'PUBLISHED'
}: {
    readonly publicationStatus?: string;
} = {}): ListingNoticesItem {
    return {
        ...base,
        name: 'Casa del centro',
        publicationStatus: publicationStatus as ListingNoticesItem['publicationStatus']
    };
}
