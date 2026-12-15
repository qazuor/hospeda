/**
 * Registry of the listing AI search verticals (HOS-3049).
 *
 * One entry per vertical served by the shared listing pipeline. The type makes
 * a new `AiListingSearchVertical` value a compile error until it has an entry.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.registry
 */

import type { AiListingSearchVertical } from '@repo/schemas';
import { EXPERIENCE_SEARCH_VERTICAL } from './experience-search.vertical.js';
import type { ListingSearchVerticalDefinition } from './listing-search.types.js';
import { VENUE_SEARCH_VERTICAL } from './venue-search.vertical.js';

/** Vertical → definition. */
export const LISTING_SEARCH_VERTICALS: Readonly<
    Record<AiListingSearchVertical, ListingSearchVerticalDefinition>
> = {
    venue: VENUE_SEARCH_VERTICAL,
    experience: EXPERIENCE_SEARCH_VERTICAL
};
