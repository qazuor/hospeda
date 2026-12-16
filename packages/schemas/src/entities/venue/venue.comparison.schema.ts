import { z } from 'zod';
import {
    MAX_COMPARE_REQUEST_IDS,
    MIN_COMPARE_REQUEST_IDS
} from '../accommodation/accommodation.comparison.schema.js';
import { VenuePublicListItemSchema } from './venue.access.schema.js';

/**
 * Schemas for the venue side-by-side comparison endpoint
 * (`POST /api/v1/protected/venues/compare`, HOS-3128).
 *
 * Mirrors the accommodation comparison contract: the request carries the IDs
 * the tourist selected, the response returns the matching venues in a PUBLIC
 * projection narrowed to the attributes the comparison matrix renders (type,
 * price range, entry price, opening hours, amenities, features, rating).
 *
 * The bounds are shape-only anti-abuse ceilings shared with accommodation
 * ({@link MAX_COMPARE_REQUEST_IDS}). The real per-plan cap comes from the same
 * catalog limit (`max_compare_items`) and is enforced by the route gate.
 */

/** Request body: the venue UUIDs to compare (same bounds as accommodation). */
export const VenueComparisonRequestSchema = z.object({
    ids: z
        .array(z.string().uuid('Invalid venue ID format'))
        .min(MIN_COMPARE_REQUEST_IDS, 'At least 2 venue IDs are required to compare')
        .max(MAX_COMPARE_REQUEST_IDS, 'Too many venue IDs for a single comparison')
});
/** Inferred type of {@link VenueComparisonRequestSchema}: the venue UUIDs to compare. */
export type VenueComparisonRequest = z.infer<typeof VenueComparisonRequestSchema>;

/**
 * One compared venue: a pick of the public list-item projection, so nothing
 * here is wider than what `GET /public/venues/:id` already publishes. The
 * nightlife entry fields are absent when the venue's `nightInfo` section is not
 * available (the public projector removes them).
 */
export const VenueComparisonItemSchema = VenuePublicListItemSchema.pick({
    id: true,
    slug: true,
    name: true,
    nameI18n: true,
    summary: true,
    summaryI18n: true,
    type: true,
    priceRange: true,
    entryKind: true,
    entryPriceFrom: true,
    openingHours: true,
    media: true,
    averageRating: true,
    reviewsCount: true,
    isFeatured: true,
    destination: true,
    amenities: true,
    features: true
});
/** Inferred type of {@link VenueComparisonItemSchema}: one compared venue in its public projection. */
export type VenueComparisonItem = z.infer<typeof VenueComparisonItemSchema>;

/** Response body: the matched venues, ordered to match the request IDs. */
export const VenueComparisonResponseSchema = z.object({
    items: z.array(VenueComparisonItemSchema)
});
/** Inferred type of {@link VenueComparisonResponseSchema}: the matched venues, ordered to match the request. */
export type VenueComparisonResponse = z.infer<typeof VenueComparisonResponseSchema>;
