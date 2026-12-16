import { z } from 'zod';
import {
    MAX_COMPARE_REQUEST_IDS,
    MIN_COMPARE_REQUEST_IDS
} from '../accommodation/accommodation.comparison.schema.js';
import { ExperiencePublicListItemSchema } from './experience.access.schema.js';

/**
 * Schemas for the experience side-by-side comparison endpoint
 * (`POST /api/v1/protected/experiences/compare`, HOS-3128).
 *
 * Mirrors the accommodation comparison contract: the request carries the IDs
 * the tourist selected, the response returns the matching experiences in a
 * PUBLIC projection narrowed to the attributes the comparison matrix renders
 * (type, price per unit, duration, amenities, features, rating).
 *
 * The bounds are shape-only anti-abuse ceilings shared with accommodation
 * ({@link MAX_COMPARE_REQUEST_IDS}). The real per-plan cap comes from the same
 * catalog limit (`max_compare_items`) and is enforced by the route gate.
 */

/** Request body: the experience UUIDs to compare (same bounds as accommodation). */
export const ExperienceComparisonRequestSchema = z.object({
    ids: z
        .array(z.string().uuid('Invalid experience ID format'))
        .min(MIN_COMPARE_REQUEST_IDS, 'At least 2 experience IDs are required to compare')
        .max(MAX_COMPARE_REQUEST_IDS, 'Too many experience IDs for a single comparison')
});
/** Inferred type of {@link ExperienceComparisonRequestSchema}: the experience UUIDs to compare. */
export type ExperienceComparisonRequest = z.infer<typeof ExperienceComparisonRequestSchema>;

/**
 * One compared experience: a pick of the public list-item projection, so
 * nothing here is wider than what `GET /public/experiences/:id` publishes.
 */
export const ExperienceComparisonItemSchema = ExperiencePublicListItemSchema.pick({
    id: true,
    slug: true,
    name: true,
    nameI18n: true,
    summary: true,
    summaryI18n: true,
    type: true,
    priceFrom: true,
    priceUnit: true,
    isPriceOnRequest: true,
    durationMinutes: true,
    media: true,
    averageRating: true,
    reviewsCount: true,
    isFeatured: true,
    destination: true,
    amenities: true,
    features: true
});
/** Inferred type of {@link ExperienceComparisonItemSchema}: one compared experience in its public projection. */
export type ExperienceComparisonItem = z.infer<typeof ExperienceComparisonItemSchema>;

/** Response body: the matched experiences, ordered to match the request IDs. */
export const ExperienceComparisonResponseSchema = z.object({
    items: z.array(ExperienceComparisonItemSchema)
});
/** Inferred type of {@link ExperienceComparisonResponseSchema}: the matched experiences, ordered to match the request. */
export type ExperienceComparisonResponse = z.infer<typeof ExperienceComparisonResponseSchema>;
