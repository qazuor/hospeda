/** Experience entry of the listing AI search registry (HOS-3049). */
import { ExperienceSearchHttpSchema } from '@repo/schemas';
import type {
    ListingSearchMapInput,
    ListingSearchParams,
    ListingSearchVerticalDefinition
} from './listing-search.types.js';

/** Centavos per peso: the experience list endpoint takes centavos. */
const CENTAVOS_PER_PESO = 100;

/** Maps the experience slot bag to public list params, normalizing inverted price bounds. */
function mapExperienceParams(input: ListingSearchMapInput): ListingSearchParams {
    const { intent, destinationId, amenityIds, featureIds } = input;
    const params: ListingSearchParams = {};
    if (destinationId !== undefined) params.destinationId = destinationId;
    if (intent.experienceType !== undefined) params.type = intent.experienceType;
    const bounds = [intent.minPrice, intent.maxPrice];
    const [low, high] =
        bounds[0] !== undefined && bounds[1] !== undefined && bounds[0] > bounds[1]
            ? [bounds[1], bounds[0]]
            : bounds;
    if (low !== undefined) params.minPrice = low * CENTAVOS_PER_PESO;
    if (high !== undefined) params.maxPrice = high * CENTAVOS_PER_PESO;
    if (intent.minRating !== undefined) params.minRating = intent.minRating;
    if (amenityIds.length > 0) params.amenities = [...amenityIds];
    if (featureIds.length > 0) params.features = [...featureIds];
    if (intent.q !== undefined) params.q = intent.q;
    return params;
}

/** The experience registry entry. */
export const EXPERIENCE_SEARCH_VERTICAL: ListingSearchVerticalDefinition = {
    vertical: 'experience',
    slotKeys: [
        'city',
        'q',
        'amenitySlugs',
        'featureSlugs',
        'minRating',
        'experienceType',
        'minPrice',
        'maxPrice'
    ],
    extractionRules: [
        'Rental types (any experienceType ending in _RENTAL) apply ONLY when the user asks to rent ("alquiler", "alquilar", "rentar", "rent", "hire", "alugar", "aluguel"). This overrides the type synonym list. An activity described as an outing (e.g. "kayak al atardecer") takes an outing type or no type, with the key word in entities.q. A rental type already in the CURRENT FILTER SET is kept unless the user changes activity.'
    ],
    subject: 'tourist experiences and activities (excursions, boat trips, rentals, guided tours)',
    mapToParams: mapExperienceParams,
    paramsSchema: ExperienceSearchHttpSchema
};
