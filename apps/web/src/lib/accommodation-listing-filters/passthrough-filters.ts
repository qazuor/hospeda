import type { PassthroughFilter } from '@/components/shared/filters/filter-types/filter.types';
import { COMPLEX_FILTER_PARAM, COMPLEX_FILTER_VALUE_BY_FAMILY } from './listing-filter-params';
import type { ParsedAccommodationListingFilters } from './parse-listing-filters';

/** Translation helpers the page already holds. */
interface PassthroughTranslators {
    readonly t: (key: string, fallback?: string, params?: Record<string, unknown>) => string;
    readonly tPlural: (key: string, count: number, params?: Record<string, unknown>) => string;
}

/**
 * Builds the filters that narrow the accommodations listing through the URL but
 * have no control in the filters panel (`maxGuests`, `maxBedrooms`,
 * `maxBathrooms`, `maxRating`, `currency`, `complejos`), so the panel can show them as
 * removable active filters (HOS-3197). Labels reuse the `aiSearch.chips.*` keys.
 *
 * @param params.filters - Output of `parseAccommodationListingFilters`.
 * @param params.t - Bound translation function.
 * @param params.tPlural - Bound plural translation function.
 * @returns One entry per active filter, in a stable order. Empty when none apply.
 */
export function buildAccommodationPassthroughFilters({
    filters,
    t,
    tPlural
}: {
    readonly filters: Pick<
        ParsedAccommodationListingFilters,
        'maxGuests' | 'maxBedrooms' | 'maxBathrooms' | 'maxRating' | 'currency' | 'family'
    >;
} & PassthroughTranslators): readonly PassthroughFilter[] {
    const result: PassthroughFilter[] = [];
    const counted = [
        ['maxGuests', filters.maxGuests],
        ['maxBedrooms', filters.maxBedrooms],
        ['maxBathrooms', filters.maxBathrooms]
    ] as const;
    for (const [id, value] of counted) {
        if (value === undefined) continue;
        result.push({
            id,
            label: tPlural(`aiSearch.chips.${id}`, value, { value }),
            params: { [id]: String(value) }
        });
    }
    if (filters.maxRating !== undefined) {
        result.push({
            id: 'maxRating',
            label: t('aiSearch.chips.maxRating', undefined, { value: filters.maxRating }),
            params: { maxRating: String(filters.maxRating) }
        });
    }
    if (filters.currency !== undefined) {
        result.push({
            id: 'currency',
            label: t('accommodations.sidebar.activeCurrency', undefined, {
                value: filters.currency
            }),
            params: { currency: filters.currency }
        });
    }
    // HOS-55: until the panel has its own control for complexes.
    if (filters.family !== undefined) {
        result.push({
            id: COMPLEX_FILTER_PARAM,
            label: t(
                filters.family === 'MULTI'
                    ? 'aiSearch.chips.familyMulti'
                    : 'aiSearch.chips.familySingle'
            ),
            params: { [COMPLEX_FILTER_PARAM]: COMPLEX_FILTER_VALUE_BY_FAMILY[filters.family] }
        });
    }
    return result;
}
