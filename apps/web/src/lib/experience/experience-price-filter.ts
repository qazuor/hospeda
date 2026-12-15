/**
 * @file experience-price-filter.ts
 * @description Pure helpers for the public experiences price filter (HOS-3052).
 *
 * The sidebar slider works in pesos (like the accommodation one), the API and
 * the `priceFrom` column work in integer centavos. This module is the one place
 * that converts between them and that sanitises the URL, so a hand-edited
 * `?minPrice=abc` degrades to "no bound" instead of reaching the API as a 400.
 *
 * Price-on-request experiences (`priceFrom` null, HOS-1943) behave as in the
 * accommodation listing: they stay in the default view, they drop out as soon as
 * a bound narrows the range (they have no price to compare), and the
 * "Incluir sin precio" toggle set to `false` removes them explicitly.
 */

import type { FilterGroup } from '@/components/shared/filters/FilterSidebar.client';
import type { TranslationFn } from '@/lib/i18n';

/** Slider lower bound, in pesos. Reaching it emits no `minPrice`. */
export const EXPERIENCE_PRICE_SLIDER_MIN = 0;
/** Slider upper bound, in pesos. Reaching it emits no `maxPrice`, so pricier tours stay listed. */
export const EXPERIENCE_PRICE_SLIDER_MAX = 100000;
/** Slider step, in pesos. */
export const EXPERIENCE_PRICE_SLIDER_STEP = 1000;

/** Price filter values as read from the URL (pesos). */
export interface ExperiencePriceFilterValues {
    readonly minPrice: number | undefined;
    readonly maxPrice: number | undefined;
    /** Only `false` is meaningful: it excludes experiences without a numeric price. */
    readonly includeNoPrice: false | undefined;
}

/** Price params in the API's unit (centavos). */
export interface ExperiencePriceApiParams {
    readonly minPrice?: number;
    readonly maxPrice?: number;
    readonly includeNoPrice?: false;
}

/**
 * Reads the price filter from the query string, dropping anything that is not
 * a finite, non-negative number.
 *
 * @param input.searchParams - The request URL's search params.
 * @returns The sanitised values, in pesos.
 */
export function parseExperiencePriceFilter({
    searchParams
}: {
    readonly searchParams: URLSearchParams;
}): ExperiencePriceFilterValues {
    const bound = (key: string): number | undefined => {
        const raw = searchParams.get(key);
        if (raw === null || raw.trim() === '') return undefined;
        const value = Number(raw);
        return Number.isFinite(value) && value >= 0 ? value : undefined;
    };
    const minPrice = bound('minPrice');
    const maxPrice = bound('maxPrice');
    // An inverted range is meaningless: ignore both bounds rather than answer an empty page.
    const inverted = minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice;
    return {
        minPrice: inverted ? undefined : minPrice,
        maxPrice: inverted ? undefined : maxPrice,
        includeNoPrice: searchParams.get('includeNoPrice') === 'false' ? false : undefined
    };
}

/**
 * Converts the URL values (pesos) to the API params (integer centavos).
 *
 * @param input.values - Output of {@link parseExperiencePriceFilter}.
 * @returns Only the params that are set.
 */
export function toExperiencePriceApiParams({
    values
}: {
    readonly values: ExperiencePriceFilterValues;
}): ExperiencePriceApiParams {
    return {
        ...(values.minPrice !== undefined && { minPrice: Math.round(values.minPrice * 100) }),
        ...(values.maxPrice !== undefined && { maxPrice: Math.round(values.maxPrice * 100) }),
        ...(values.includeNoPrice === false && { includeNoPrice: false as const })
    };
}

/**
 * Builds the sidebar's price group (a dual range with the unpriced toggle).
 *
 * @param input.t - Translation function.
 * @returns The filter group to place in the experiences sidebar.
 */
export function buildExperiencePriceFilterGroup({ t }: { readonly t: TranslationFn }): FilterGroup {
    return {
        id: 'price',
        label: t('experience.listing.priceRange', 'Precio desde'),
        type: 'dual-range',
        defaultExpanded: true,
        min: EXPERIENCE_PRICE_SLIDER_MIN,
        max: EXPERIENCE_PRICE_SLIDER_MAX,
        step: EXPERIENCE_PRICE_SLIDER_STEP,
        format: 'currency',
        includeNullLabel: t('experience.listing.includeNoPrice', 'Incluir "Consultar precio"'),
        includeNullParam: 'includeNoPrice',
        defaultIncludeNull: true
    };
}
