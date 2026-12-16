/**
 * Experience ("Experiencias") entry of the listing AI search registry
 * (HOS-3049).
 *
 * Filters it can emit are exactly the ones `ExperienceSearchHttpSchema` and
 * the experience listing page read: destination, experience type, price
 * bounds, minimum rating, amenities, features and `q`. Duration is not a list
 * filter, so the model cannot ask for it.
 *
 * Prices: the slot bag carries whole PESOS (what users say, and what the
 * listing URL carries); the API param is integer CENTAVOS, like `priceFrom`.
 *
 * @module apps/api/routes/ai/protected/listing-search/experience-search.vertical
 */

import { ExperienceSearchHttpSchema, ExperienceTypeEnum } from '@repo/schemas';
import { buildEnumGlossaryLines } from './listing-search.glossary.js';
import type {
    ListingSearchMapInput,
    ListingSearchParams,
    ListingSearchVerticalDefinition
} from './listing-search.types.js';

/** Centavos per peso: the experience list endpoint takes centavos. */
const CENTAVOS_PER_PESO = 100;

/** Colloquial words per experience type that the i18n labels do not carry. */
export const EXPERIENCE_TYPE_SYNONYMS: Readonly<Record<ExperienceTypeEnum, readonly string[]>> = {
    [ExperienceTypeEnum.CAR_RENTAL]: ['alquiler de auto', 'rent a car', 'auto', 'carro'],
    [ExperienceTypeEnum.BIKE_RENTAL]: ['bici', 'bicicleta', 'bike'],
    [ExperienceTypeEnum.KAYAK_RENTAL]: ['kayak', 'canoa', 'remo', 'caiaque'],
    [ExperienceTypeEnum.QUAD_RENTAL]: ['cuatri', 'cuatriciclo', 'quad', 'atv', 'quadriciclo'],
    [ExperienceTypeEnum.TOUR_GUIDE]: ['guía', 'guía turístico', 'tour guide', 'guia'],
    [ExperienceTypeEnum.GUIDED_VISIT]: ['visita guiada', 'recorrido guiado', 'guided tour'],
    [ExperienceTypeEnum.EXCURSION]: ['excursión', 'paseo', 'day trip', 'passeio'],
    [ExperienceTypeEnum.BOAT_TRIP]: [
        'lancha',
        'barco',
        'bote',
        'navegación',
        'paseo por el río',
        'boat',
        'passeio de barco'
    ],
    [ExperienceTypeEnum.FISHING_CHARTER]: ['pesca', 'pescar', 'fishing', 'pescaria'],
    [ExperienceTypeEnum.BIRD_WATCHING]: [
        'avistaje de aves',
        'aves',
        'pájaros',
        'birding',
        'observação de aves'
    ],
    [ExperienceTypeEnum.CULTURAL_TOUR]: ['tour cultural', 'historia', 'patrimonio', 'cultural'],
    [ExperienceTypeEnum.WINE_TASTING]: ['vino', 'vinos', 'degustación', 'bodega', 'wine', 'vinho'],
    [ExperienceTypeEnum.OUTDOOR_ADVENTURE]: [
        'aventura',
        'trekking',
        'tirolesa',
        'adventure',
        'aventura ao ar livre'
    ],
    [ExperienceTypeEnum.OTHER]: []
};

/**
 * Prompt fragment for the experience-only slots plus their glossary.
 *
 * @returns The fragment.
 */
function buildExperiencePromptFragment(): string {
    return [
        '- entities.experienceType: the kind of activity (value before the colon below). Never use OTHER for a word you recognise below.',
        ...buildEnumGlossaryLines({
            values: Object.values(ExperienceTypeEnum),
            labelKey: (value) => `experience.type.${value}`,
            synonyms: EXPERIENCE_TYPE_SYNONYMS
        }),
        '- entities.minPrice / entities.maxPrice: price bounds in WHOLE ARGENTINE PESOS, as integers ("hasta 20 mil" = maxPrice 20000, "menos de 15.000" = maxPrice 15000). null when the user names no price.',
        'Duration ("2 horas", "medio día") is NOT a filter: put it in entities.q only if it is the only thing the user asked for, otherwise ignore it.'
    ].join('\n');
}

/**
 * Maps the experience slot bag onto `GET /api/v1/public/experiences` params.
 * An inverted price range is swapped rather than dropped: "entre 20 y 10 mil"
 * still means a range.
 *
 * @param input - See {@link ListingSearchMapInput}.
 * @returns The candidate params.
 */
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
    subject: 'tourist experiences and activities (excursions, boat trips, rentals, guided tours)',
    buildPromptFragment: buildExperiencePromptFragment,
    mapToParams: mapExperienceParams,
    paramsSchema: ExperienceSearchHttpSchema
};
