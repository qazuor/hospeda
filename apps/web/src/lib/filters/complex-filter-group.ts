/**
 * @file complex-filter-group.ts
 * @description The "Complejos" filter of the accommodation listings and the map (HOS-55): show
 * all, no complexes, or only complexes and hotels. Its URL param is `complejos`.
 */

import type { FilterGroup } from '@/components/shared/filters/FilterSidebar.client';
import {
    COMPLEX_FILTER_PARAM,
    COMPLEX_FILTER_VALUE_BY_FAMILY
} from '@/lib/accommodation-listing-filters/listing-filter-params';
import type { ParsedAccommodationListingFilters } from '@/lib/accommodation-listing-filters/parse-listing-filters';
import type { TranslationFn } from '@/lib/i18n';

type ComplexFilterFamily = NonNullable<ParsedAccommodationListingFilters['family']>;

/** Label of one active value, the same words in the panel and in the empty state. */
export function getComplexFilterLabel({
    family,
    t
}: {
    readonly family: ComplexFilterFamily;
    readonly t: TranslationFn;
}): string {
    return family === 'MULTI'
        ? t('aiSearch.chips.familyMulti', 'Solo complejos')
        : t('aiSearch.chips.familySingle', 'Sin complejos');
}

/**
 * Builds the filter group.
 *
 * @param input.t - Translations of the page.
 */
export function buildComplexFilterGroup({ t }: { readonly t: TranslationFn }): FilterGroup {
    return {
        id: COMPLEX_FILTER_PARAM,
        label: t('accommodations.sidebar.complexes', 'Complejos'),
        type: 'radio',
        options: [
            { value: '', label: t('accommodations.sidebar.complexesAll', 'Mostrar todo') },
            ...(['SINGLE', 'MULTI'] as const).map((family) => ({
                value: COMPLEX_FILTER_VALUE_BY_FAMILY[family],
                label: getComplexFilterLabel({ family, t })
            }))
        ]
    };
}

/**
 * Initial value of the group for the panel. An absent or invalid param gives none, so that the
 * panel starts in "show all".
 *
 * @param input.family - What the page read from the URL.
 */
export function buildComplexInitialParams({
    family
}: {
    readonly family: ComplexFilterFamily | undefined;
}): Readonly<Record<string, string>> {
    return family === undefined
        ? {}
        : { [COMPLEX_FILTER_PARAM]: COMPLEX_FILTER_VALUE_BY_FAMILY[family] };
}
