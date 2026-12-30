/**
 * @file accommodation-results-href.ts
 * @description Builds the accommodation listing URL ("Ver todos") from the params
 * of the accommodation AI search `filters` event (HOS-3158).
 *
 * The emitted `params` are `AccommodationSearchHttp` (post-Zod-coercion). This
 * builder turns them into `/{locale}/alojamientos/?<query>` in the shape the
 * listing page reads, applying the two name translations and dropping empty
 * values. The preview loader re-reads that URL through
 * `readAccommodationListingQuery`, so the preview always equals the first rows of
 * the listing the link opens.
 */

import type { AccommodationSearchHttp } from '@repo/schemas';
import {
    COMPLEX_FILTER_PARAM,
    COMPLEX_FILTER_VALUE_BY_FAMILY
} from '@/lib/accommodation-listing-filters/listing-filter-params';
import { canonicalizeFacetValues } from '@/lib/filters/canonical-facet-order';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/**
 * Serializes one param value into the query string form the listing reads:
 * arrays comma-joined in canonical facet order (HOS-524), dates as `YYYY-MM-DD`,
 * booleans as `'true'` (false/absent dropped), empty values dropped.
 */
function setParam(
    search: URLSearchParams,
    key: string,
    value: string | number | boolean | readonly string[] | Date | undefined
): void {
    if (value === undefined || value === null) return;
    let text: string;
    if (Array.isArray(value)) {
        text = canonicalizeFacetValues({ values: value }).join(',');
    } else if (value instanceof Date) {
        text = value.toISOString().slice(0, 10);
    } else if (typeof value === 'boolean') {
        text = value ? 'true' : '';
    } else {
        text = String(value);
    }
    if (text !== '') search.set(key, text);
}

/**
 * Builds the accommodation listing URL for a turn's search params.
 *
 * Name translations applied (see the issue's filter table):
 * - `destinationId` (singular) → `destinationIds` (the listing only reads the plural).
 * - `minGuests` → `adults` (the listing derives `minGuests = adults + children`,
 *   and `children` defaults to 0, so `adults=N` yields `minGuests=N`).
 * - `family` → `complejos=solo|sin` (HOS-55).
 *
 * Prices stay raw numbers (accommodation prices are pesos end-to-end; unlike
 * experiences there is no centavo ↔ peso conversion in the listing).
 *
 * @param input.locale - Active locale for the listing path prefix.
 * @param input.params - The turn's `filters.params` (`AccommodationSearchHttp`).
 * @returns A same-origin, locale-prefixed href (no `sortBy` — the listing's own
 *   sort and page size decide ordering).
 */
export function buildAccommodationResultsHref({
    locale,
    params
}: {
    readonly locale: SupportedLocale;
    readonly params: AccommodationSearchHttp;
}): string {
    const search = new URLSearchParams();

    // Destination: the listing reads only the plural `destinationIds`. The nearby
    // expansion array (anchor + neighbors) wins over the singular id when both
    // are present, matching the search's own precedence.
    let destinationIds: readonly string[] | undefined;
    if (params.destinationIds !== undefined && params.destinationIds.length > 0) {
        destinationIds = params.destinationIds;
    } else if (params.destinationId !== undefined) {
        destinationIds = [params.destinationId];
    }
    setParam(search, 'destinationIds', destinationIds);

    setParam(search, 'q', params.q);
    setParam(search, 'type', params.type);
    setParam(
        search,
        COMPLEX_FILTER_PARAM,
        params.family && COMPLEX_FILTER_VALUE_BY_FAMILY[params.family]
    );

    // Geo / POI proximity (the three travel together; poiId/poiSlug passed through).
    setParam(search, 'latitude', params.latitude);
    setParam(search, 'longitude', params.longitude);
    setParam(search, 'radius', params.radius);
    setParam(search, 'poiId', params.poiId);
    setParam(search, 'poiSlug', params.poiSlug);

    // Capacity. `minGuests` becomes `adults`; `maxGuests` is a listing param now.
    setParam(search, 'adults', params.minGuests);
    setParam(search, 'maxGuests', params.maxGuests);
    setParam(search, 'minBedrooms', params.minBedrooms);
    setParam(search, 'maxBedrooms', params.maxBedrooms);
    setParam(search, 'minBathrooms', params.minBathrooms);
    setParam(search, 'maxBathrooms', params.maxBathrooms);

    // Price + currency (raw numbers; currency validated by the listing parser).
    setParam(search, 'minPrice', params.minPrice);
    setParam(search, 'maxPrice', params.maxPrice);
    setParam(search, 'currency', params.currency);

    // Rating.
    setParam(search, 'minRating', params.minRating);
    setParam(search, 'maxRating', params.maxRating);

    // Boolean amenity shortcuts — emitted as `'true'` only.
    setParam(search, 'hasPool', params.hasPool);
    setParam(search, 'hasWifi', params.hasWifi);
    setParam(search, 'allowsPets', params.allowsPets);
    setParam(search, 'hasParking', params.hasParking);
    setParam(search, 'isFeatured', params.isFeatured);

    // Catalog UUID arrays.
    setParam(search, 'amenities', params.amenities);
    setParam(search, 'features', params.features);

    // Availability dates.
    setParam(search, 'checkIn', params.checkIn);
    setParam(search, 'checkOut', params.checkOut);

    const query = search.toString();
    const path = buildUrl({ locale, path: 'alojamientos' });
    return query === '' ? path : `${path}?${query}`;
}
