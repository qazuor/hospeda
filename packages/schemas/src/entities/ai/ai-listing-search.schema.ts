import { z } from 'zod';
import { VENUE_BUSINESS_LINE_VALUES } from '../../catalog/business-lines.js';
import { ExperienceTypeEnumSchema } from '../../enums/experience-type.schema.js';
import { PriceRangeEnumSchema } from '../../enums/price-range.schema.js';
import { VenueTypeEnumSchema } from '../../enums/venue-type.schema.js';

/**
 * Schemas for the conversational AI search on the venue ("Comer y salir") and
 * experience ("Experiencias") listings (HOS-3049).
 *
 * Accommodation keeps its own, much richer slot bag
 * (`SearchIntentEntitiesSchema`, SPEC-199/212). These two verticals share ONE
 * flat slot bag ({@link AiListingSearchIntentSchema}): each vertical's API
 * registry entry declares which of its keys the model may fill, so a venue
 * search can never emit an experience slot and vice versa.
 *
 * The emitted `params` are validated server-side against the vertical's real
 * public list schema (`VenueSearchHttpSchema` / `ExperienceSearchHttpSchema`)
 * before they leave the API, so the model can only produce filters that exist.
 */

/** Every vertical the conversational AI search serves. */
export const AiSearchVerticalSchema = z.enum(['accommodation', 'venue', 'experience']);

/** One of {@link AiSearchVerticalSchema}'s values. */
export type AiSearchVertical = z.infer<typeof AiSearchVerticalSchema>;

/** The verticals served by the shared listing pipeline (everything but accommodation). */
export const AiListingSearchVerticalSchema = z.enum(['venue', 'experience']);

/** One of {@link AiListingSearchVerticalSchema}'s values. */
export type AiListingSearchVertical = z.infer<typeof AiListingSearchVerticalSchema>;

/** A catalog slug as the model emits it (amenity / feature rows). */
const CatalogSlugSchema = z.string().min(1).max(80);

/**
 * The accumulated filter slots of a venue / experience search conversation.
 *
 * Every slot is optional and absent when unknown. The client echoes this bag
 * back as `listingFilters` on the next turn so the model can refine it.
 *
 * @property city - City name the user mentioned; resolved server-side to a destination.
 * @property q - Free-text keywords. Terms that map to no real filter land here
 *   instead of failing the search.
 * @property amenitySlugs - Amenity catalog slugs scoped to the vertical.
 * @property featureSlugs - Feature catalog slugs scoped to the vertical (venue "aptos").
 * @property minRating - Minimum average rating (0–5).
 * @property venueType - Venue sub-type (venue only).
 * @property businessLine - Venue business line (venue only).
 * @property priceRange - Venue price tier (venue only).
 * @property experienceType - Experience sub-type (experience only).
 * @property minPrice - Minimum starting price in whole pesos (experience only).
 * @property maxPrice - Maximum starting price in whole pesos (experience only).
 */
export const AiListingSearchIntentSchema = z
    .object({
        city: z.string().trim().min(1).max(100).optional(),
        q: z.string().trim().min(1).max(100).optional(),
        amenitySlugs: z.array(CatalogSlugSchema).max(20).optional(),
        featureSlugs: z.array(CatalogSlugSchema).max(20).optional(),
        minRating: z.number().min(0).max(5).optional(),
        venueType: VenueTypeEnumSchema.optional(),
        businessLine: z.enum(VENUE_BUSINESS_LINE_VALUES).optional(),
        priceRange: PriceRangeEnumSchema.optional(),
        experienceType: ExperienceTypeEnumSchema.optional(),
        minPrice: z.number().int().min(0).optional(),
        maxPrice: z.number().int().min(0).optional()
    })
    .strict();

/** Inferred type of {@link AiListingSearchIntentSchema}. */
export type AiListingSearchIntent = z.infer<typeof AiListingSearchIntentSchema>;

/** One key of {@link AiListingSearchIntentSchema}. */
export type AiListingSearchIntentKey = keyof AiListingSearchIntent;

/** A single URL-ready query value of a listing search (`?key=value`). */
export const AiListingSearchParamValueSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.string())
]);

/**
 * Most unapplied terms one `filters` event lists (HOS-3049). The API keeps the
 * first ones and reports how many it left out in `unappliedTermsOmitted`, so
 * the event always validates and nothing is silently lost.
 */
export const AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS = 20;

/**
 * Payload of the `filters` SSE event for a venue / experience search turn.
 *
 * @property vertical - Which listing the params belong to.
 * @property params - Query params for the vertical's public list endpoint
 *   (already validated against its `*SearchHttpSchema`). Prices are integer
 *   centavos, like the endpoint expects.
 * @property broadenedParams - One broader alternative (no type / category, the
 *   key word as `q`) the client tries only when `params` answers zero (HOS-4510).
 * @property intent - The accumulated slot bag; echoed back next turn.
 * @property confidence - Model's self-assessed extraction confidence in [0, 1].
 * @property unappliedTerms - Request parts that became neither a filter nor `q`
 *   (at most {@link AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS}).
 * @property unappliedTermsOmitted - How many more unapplied terms were left out
 *   of `unappliedTerms` by the cap.
 */
export const AiListingSearchFiltersEventSchema = z.object({
    vertical: AiListingSearchVerticalSchema,
    params: z.record(z.string(), AiListingSearchParamValueSchema),
    broadenedParams: z.record(z.string(), AiListingSearchParamValueSchema).optional(),
    intent: AiListingSearchIntentSchema,
    confidence: z.number().min(0).max(1).optional(),
    /**
     * HOS-3049: parts of the request that could not be applied as a filter nor
     * as the (single-term) free-text query. The panel tells the user about them.
     */
    unappliedTerms: z
        .array(z.string().trim().min(1).max(100))
        .max(AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS)
        .optional(),
    unappliedTermsOmitted: z.number().int().min(0).optional()
});

/** Inferred type of {@link AiListingSearchFiltersEventSchema}. */
export type AiListingSearchFiltersEvent = z.infer<typeof AiListingSearchFiltersEventSchema>;
