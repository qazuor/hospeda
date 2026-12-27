/** Venue entry of the listing AI search registry (HOS-3049). */
import { VenueSearchHttpSchema } from '@repo/schemas';
import type {
    ListingSearchMapInput,
    ListingSearchParams,
    ListingSearchVerticalDefinition
} from './listing-search.types.js';

/** Maps the venue slot bag onto `GET /api/v1/public/venues` params. */
function mapVenueParams(input: ListingSearchMapInput): ListingSearchParams {
    const { intent, destinationId, amenityIds, featureIds } = input;
    const params: ListingSearchParams = {};
    if (destinationId !== undefined) params.destinationId = destinationId;
    if (intent.venueType !== undefined) params.type = intent.venueType;
    if (intent.businessLine !== undefined) params.businessLine = intent.businessLine;
    if (intent.priceRange !== undefined) params.priceRange = intent.priceRange;
    if (intent.minRating !== undefined) params.minRating = intent.minRating;
    if (amenityIds.length > 0) params.amenities = [...amenityIds];
    if (featureIds.length > 0) params.features = [...featureIds];
    if (intent.q !== undefined) params.q = intent.q;
    return params;
}

/** The venue registry entry. */
export const VENUE_SEARCH_VERTICAL: ListingSearchVerticalDefinition = {
    vertical: 'venue',
    slotKeys: [
        'city',
        'q',
        'amenitySlugs',
        'featureSlugs',
        'minRating',
        'venueType',
        'businessLine',
        'priceRange'
    ],
    extractionRules: [],
    subject: 'places to eat and go out (restaurants, bars, cafés, nightlife)',
    mapToParams: mapVenueParams,
    paramsSchema: VenueSearchHttpSchema
};
