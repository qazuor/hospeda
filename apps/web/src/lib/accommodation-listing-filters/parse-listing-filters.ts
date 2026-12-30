import {
    ACCOMMODATION_FAMILY_FILTERS,
    type AccommodationFamilyFilter,
    PriceCurrencyEnum
} from '@repo/schemas';
import { buildAvailabilityParams } from '@/lib/availability-params';
import {
    ACCOMMODATION_LISTING_FILTER_PARAMS,
    COMPLEX_FILTER_PARAM,
    COMPLEX_FILTER_VALUE_BY_FAMILY
} from './listing-filter-params';

/** Currency codes the listing accepts (`AccommodationSearchHttpSchema.currency`). */
const PRICE_CURRENCY_VALUES: ReadonlySet<string> = new Set(Object.values(PriceCurrencyEnum));

/** Query params that change ordering only. They are never filters but must survive pagination. */
const PAGINATION_CARRIED_CONTROL_PARAMS = ['sortBy', 'sortOrder'] as const;

/** Filter keys sent to `accommodationsApi.list`. Mirrors the keys the listing pages used to build by hand. */
export interface AccommodationListingApiQuery {
    readonly q?: string;
    readonly types?: string;
    readonly type?: string;
    readonly family?: AccommodationFamilyFilter;
    readonly destinationIds?: string;
    readonly minPrice?: number;
    readonly maxPrice?: number;
    readonly isFeatured?: true;
    readonly minGuests?: number;
    readonly minBedrooms?: number;
    readonly minBathrooms?: number;
    readonly minRating?: number;
    readonly maxGuests?: number;
    readonly maxBedrooms?: number;
    readonly maxBathrooms?: number;
    readonly maxRating?: number;
    readonly currency?: string;
    readonly amenities?: string;
    readonly features?: string;
    readonly includeNoPrice?: false;
    readonly includeNoReviews?: false;
    readonly hasWifi?: true;
    readonly hasPool?: true;
    readonly hasParking?: true;
    readonly allowsPets?: true;
    readonly latitude?: number;
    readonly longitude?: number;
    readonly radius?: number;
    readonly poiId?: string;
    readonly poiSlug?: string;
    readonly checkIn?: string;
    readonly checkOut?: string;
}

/** Parsed listing filters shared by the listing pages. */
export interface ParsedAccommodationListingFilters {
    readonly apiQuery: AccommodationListingApiQuery;
    /** Allowlisted params (plus sort) as received, for pagination links. `page` is never included. */
    readonly paginationParams: URLSearchParams;
    readonly q?: string;
    readonly types?: string;
    readonly legacyType?: string;
    /** From `complejos=solo|sin`; any other value is ignored (HOS-55). */
    readonly family?: AccommodationFamilyFilter;
    readonly destinationIds?: string;
    readonly minPrice?: number;
    readonly maxPrice?: number;
    readonly adults?: number;
    readonly childrenCount?: number;
    readonly minBedrooms?: number;
    readonly minBathrooms?: number;
    readonly minRating?: number;
    readonly maxGuests?: number;
    readonly maxBedrooms?: number;
    readonly maxBathrooms?: number;
    readonly maxRating?: number;
    readonly currency?: string;
    readonly amenitiesParam?: string;
    readonly featuresParam?: string;
    readonly includeNoPrice?: false;
    readonly includeNoReviews?: false;
    readonly hasWifi?: true;
    readonly hasPool?: true;
    readonly hasParking?: true;
    readonly allowsPets?: true;
    readonly isFeatured?: true;
    readonly latitude: number;
    readonly longitude: number;
    readonly radius: number;
    readonly hasLatLongRadius: boolean;
    readonly hasPoiRadius: boolean;
    readonly hasGeoRadius: boolean;
    readonly poiIdRaw?: string;
    readonly poiSlugRaw?: string;
    readonly checkIn?: string;
    readonly checkOut?: string;
    readonly availabilityParams: ReturnType<typeof buildAvailabilityParams>;
    readonly minGuests?: number;
}

/**
 * Reads ONLY the allowlisted listing filter params and derives the API query and
 * the pagination params from them. Anything else in the URL is ignored.
 *
 * Coercion and defaults are identical to what the listing pages did inline.
 *
 * @param input.searchParams - The request URL's search params.
 * @param input.ignoreTypeFacet - Skip `types`/`type` (the type is fixed by the URL path).
 * @returns Parsed values, the API query and the pagination params.
 */
export function parseAccommodationListingFilters(input: {
    readonly searchParams: URLSearchParams;
    readonly ignoreTypeFacet?: boolean;
}): ParsedAccommodationListingFilters {
    const raw = new Map<string, string>();
    for (const param of ACCOMMODATION_LISTING_FILTER_PARAMS) {
        if (input.ignoreTypeFacet && (param === 'types' || param === 'type')) continue;
        const value = input.searchParams.get(param);
        if (value !== null) raw.set(param, value);
    }
    const text = (key: string): string | undefined => raw.get(key);
    const numeric = (key: string): number | undefined => {
        const value = raw.get(key);
        return value ? Number(value) : undefined;
    };
    /**
     * Finite-number variant of {@link numeric}. Unlike the pre-existing params
     * (whose values the API re-coerces and rejects), the newly added bounds must
     * never forward a non-finite value: an invalid value is dropped, not sent.
     */
    const finiteNumber = (key: string): number | undefined => {
        const value = numeric(key);
        return value !== undefined && Number.isFinite(value) ? value : undefined;
    };
    const isTrue = (key: string): true | undefined => (raw.get(key) === 'true' ? true : undefined);
    const isFalse = (key: string): false | undefined =>
        raw.get(key) === 'false' ? false : undefined;

    const q = text('q');
    const types = text('types');
    const legacyType = text('type');
    const complexFilter = text(COMPLEX_FILTER_PARAM);
    const family = ACCOMMODATION_FAMILY_FILTERS.find(
        (value) => COMPLEX_FILTER_VALUE_BY_FAMILY[value] === complexFilter
    );
    const destinationIds = text('destinationIds');
    const minPrice = numeric('minPrice');
    const maxPrice = numeric('maxPrice');
    const adults = numeric('adults');
    const childrenCount = numeric('children');
    const minBedrooms = numeric('minBedrooms');
    const minBathrooms = numeric('minBathrooms');
    const minRating = numeric('minRating');
    const maxGuests = finiteNumber('maxGuests');
    const maxBedrooms = finiteNumber('maxBedrooms');
    const maxBathrooms = finiteNumber('maxBathrooms');
    const maxRating = finiteNumber('maxRating');
    const currencyRaw = text('currency');
    const currency =
        currencyRaw !== undefined && PRICE_CURRENCY_VALUES.has(currencyRaw)
            ? currencyRaw
            : undefined;
    const amenitiesParam = text('amenities');
    const featuresParam = text('features');
    const includeNoPrice = isFalse('includeNoPrice');
    const includeNoReviews = isFalse('includeNoReviews');
    const hasWifi = isTrue('hasWifi');
    const hasPool = isTrue('hasPool');
    const hasParking = isTrue('hasParking');
    const allowsPets = isTrue('allowsPets');
    const isFeatured = isTrue('isFeatured');

    const latitudeRaw = raw.get('latitude');
    const longitudeRaw = raw.get('longitude');
    const radiusRaw = raw.get('radius');
    const latitude = latitudeRaw === undefined ? Number.NaN : Number.parseFloat(latitudeRaw);
    const longitude = longitudeRaw === undefined ? Number.NaN : Number.parseFloat(longitudeRaw);
    const radius = radiusRaw === undefined ? Number.NaN : Number.parseFloat(radiusRaw);
    const hasLatLongRadius =
        Number.isFinite(latitude) && Number.isFinite(longitude) && Number.isFinite(radius);

    // `poiId` wins over `poiSlug`, mirroring the server's own precedence.
    const poiIdRaw = text('poiId');
    const poiSlugRaw = poiIdRaw ? undefined : text('poiSlug');
    const hasPoiRadius = Boolean((poiIdRaw || poiSlugRaw) && Number.isFinite(radius));
    const hasGeoRadius = hasLatLongRadius || hasPoiRadius;

    const checkIn = text('checkIn');
    const checkOut = text('checkOut');
    const availabilityParams = buildAvailabilityParams({ checkIn, checkOut });

    const guestCount = (adults ?? 0) + (childrenCount ?? 0);
    const minGuests = guestCount > 0 ? guestCount : undefined;

    const apiQuery: AccommodationListingApiQuery = {
        q,
        types,
        type: legacyType,
        family,
        destinationIds,
        minPrice,
        maxPrice,
        isFeatured,
        minGuests,
        minBedrooms,
        minBathrooms,
        minRating,
        maxGuests,
        maxBedrooms,
        maxBathrooms,
        maxRating,
        currency,
        amenities: amenitiesParam,
        features: featuresParam,
        includeNoPrice,
        includeNoReviews,
        hasWifi,
        hasPool,
        hasParking,
        allowsPets,
        latitude: hasLatLongRadius ? latitude : undefined,
        longitude: hasLatLongRadius ? longitude : undefined,
        radius: hasGeoRadius ? radius : undefined,
        poiId: poiIdRaw,
        poiSlug: poiSlugRaw,
        ...availabilityParams
    };

    const paginationParams = new URLSearchParams();
    for (const [key, value] of raw) paginationParams.set(key, value);
    for (const key of PAGINATION_CARRIED_CONTROL_PARAMS) {
        const value = input.searchParams.get(key);
        if (value !== null) paginationParams.set(key, value);
    }

    return {
        apiQuery,
        paginationParams,
        q,
        types,
        legacyType,
        family,
        destinationIds,
        minPrice,
        maxPrice,
        adults,
        childrenCount,
        minBedrooms,
        minBathrooms,
        minRating,
        maxGuests,
        maxBedrooms,
        maxBathrooms,
        maxRating,
        currency,
        amenitiesParam,
        featuresParam,
        includeNoPrice,
        includeNoReviews,
        hasWifi,
        hasPool,
        hasParking,
        allowsPets,
        isFeatured,
        latitude,
        longitude,
        radius,
        hasLatLongRadius,
        hasPoiRadius,
        hasGeoRadius,
        poiIdRaw,
        poiSlugRaw,
        checkIn,
        checkOut,
        availabilityParams,
        minGuests
    };
}
