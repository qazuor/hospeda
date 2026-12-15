/**
 * Venue ("Comer y salir") entry of the listing AI search registry (HOS-3049).
 *
 * Filters it can emit are exactly the ones `VenueSearchHttpSchema` and the
 * venue listing pages read: destination, venue type, business line, price
 * tier, minimum rating, amenities, features (the "apto" filter) and `q`.
 * Opening hours are not a list filter, so the model cannot ask for them.
 *
 * @module apps/api/routes/ai/protected/listing-search/venue-search.vertical
 */

import {
    PriceRangeEnum,
    VENUE_BUSINESS_LINE_VALUES,
    VenueSearchHttpSchema,
    VenueTypeEnum
} from '@repo/schemas';
import { buildEnumGlossaryLines } from './listing-search.glossary.js';
import type {
    ListingSearchMapInput,
    ListingSearchParams,
    ListingSearchVerticalDefinition
} from './listing-search.types.js';

/** Colloquial words per venue type that the i18n labels do not carry. */
export const VENUE_TYPE_SYNONYMS: Readonly<Record<VenueTypeEnum, readonly string[]>> = {
    [VenueTypeEnum.RESTAURANT]: ['resto', 'restorán', 'comedor', 'restaurant', 'diner'],
    [VenueTypeEnum.BAR]: ['barcito', 'tragos', 'cocktail bar', 'barzinho'],
    [VenueTypeEnum.CAFE]: ['cafetería', 'confitería', 'coffee shop', 'cafeteria'],
    [VenueTypeEnum.PARRILLA]: [
        'asado',
        'asador',
        'parrillada',
        'barbacoa',
        'grill',
        'steakhouse',
        'churrascaria'
    ],
    [VenueTypeEnum.CERVECERIA]: ['birra', 'cerveza artesanal', 'brewery', 'brewpub', 'cervejaria'],
    [VenueTypeEnum.HELADERIA]: ['helado', 'helados', 'ice cream', 'sorvete', 'sorveteria'],
    [VenueTypeEnum.PANADERIA]: ['facturas', 'pan', 'bakery', 'padaria'],
    [VenueTypeEnum.ROTISERIA]: [
        'comida para llevar',
        'takeaway',
        'take away',
        'comida para viagem'
    ],
    [VenueTypeEnum.FOOD_TRUCK]: ['carrito', 'food trucks'],
    [VenueTypeEnum.PUB]: ['pub irlandés', 'irish pub'],
    [VenueTypeEnum.BOLICHE]: [
        'disco',
        'discoteca',
        'bailar',
        'nightclub',
        'club',
        'balada',
        'boate'
    ]
};

/** Colloquial words per price tier. */
const PRICE_RANGE_SYNONYMS: Readonly<Record<PriceRangeEnum, readonly string[]>> = {
    [PriceRangeEnum.BUDGET]: ['barato', 'económico', 'accesible', 'cheap'],
    [PriceRangeEnum.MID]: ['precio medio', 'moderado', 'mid-range', 'preço médio'],
    [PriceRangeEnum.HIGH]: ['caro', 'expensive'],
    [PriceRangeEnum.PREMIUM]: ['de lujo', 'gourmet', 'alta cocina', 'fine dining', 'luxo']
};

/** Words per business line (the line's i18n label is added on top). */
const BUSINESS_LINE_SYNONYMS: Readonly<
    Record<(typeof VENUE_BUSINESS_LINE_VALUES)[number], readonly string[]>
> = {
    food: ['comer', 'dónde comer', 'comida', 'restaurantes', 'eat'],
    nightlife: ['salir', 'salir de noche', 'tomar algo', 'bailar', 'going out', 'sair à noite']
};

/**
 * Prompt fragment for the venue-only slots plus their glossary.
 *
 * @returns The fragment.
 */
function buildVenuePromptFragment(): string {
    return [
        '- entities.venueType: the kind of place (value before the colon below). Use the MOST SPECIFIC match: "asado"/"parrilla" is PARRILLA, never RESTAURANT.',
        ...buildEnumGlossaryLines({
            values: Object.values(VenueTypeEnum),
            labelKey: (value) => `venue.types.${value}`,
            synonyms: VENUE_TYPE_SYNONYMS
        }),
        '- entities.businessLine: set ONLY when the user asks broadly for eating (food) or going out at night (nightlife) without naming a specific kind of place.',
        ...buildEnumGlossaryLines({
            values: [...VENUE_BUSINESS_LINE_VALUES],
            labelKey: (value) => `venue.owner.businessLines.${value}.label`,
            synonyms: BUSINESS_LINE_SYNONYMS
        }),
        '- entities.priceRange: the price tier the user asks for.',
        ...buildEnumGlossaryLines({
            values: Object.values(PriceRangeEnum),
            labelKey: (value) => `venue.card.priceRange.${value}`,
            synonyms: PRICE_RANGE_SYNONYMS
        }),
        'Dietary needs (sin TACC / celíaco, vegano, vegetariano, sin lactosa) are feature slugs: use the allowed feature slugs for them.'
    ].join('\n');
}

/**
 * Maps the venue slot bag onto `GET /api/v1/public/venues` params.
 *
 * @param input - See {@link ListingSearchMapInput}.
 * @returns The candidate params.
 */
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
    subject: 'places to eat and go out (restaurants, bars, cafés, nightlife)',
    buildPromptFragment: buildVenuePromptFragment,
    mapToParams: mapVenueParams,
    paramsSchema: VenueSearchHttpSchema
};
