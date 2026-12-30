import type { AccommodationFamilyFilter } from '@repo/schemas';

/**
 * Listing URL param about complexes and hotels (HOS-55). Absent shows every listing.
 * It is the only place that ties the URL words to the `family` values of the API.
 */
export const COMPLEX_FILTER_PARAM = 'complejos';

/** URL value of {@link COMPLEX_FILTER_PARAM} per `family` value. */
export const COMPLEX_FILTER_VALUE_BY_FAMILY: Readonly<Record<AccommodationFamilyFilter, string>> = {
    SINGLE: 'sin',
    MULTI: 'solo'
};

/** Query parameters accepted from public accommodation listing URLs. */
export const ACCOMMODATION_LISTING_FILTER_PARAMS = [
    'q',
    'types',
    'type',
    COMPLEX_FILTER_PARAM,
    'destinationIds',
    'minPrice',
    'maxPrice',
    'includeNoPrice',
    'adults',
    'children',
    'minBedrooms',
    'minBathrooms',
    'maxGuests',
    'maxBedrooms',
    'maxBathrooms',
    'maxRating',
    'currency',
    'features',
    'amenities',
    'hasWifi',
    'hasPool',
    'hasParking',
    'allowsPets',
    'minRating',
    'includeNoReviews',
    'isFeatured',
    'latitude',
    'longitude',
    'radius',
    'poiId',
    'poiSlug',
    'checkIn',
    'checkOut'
] as const;

/** Legitimate listing controls that do not filter accommodation results. */
export const LISTING_NON_FILTER_PARAMS = ['page', 'sortBy', 'sortOrder'] as const;
