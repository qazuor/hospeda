/**
 * @file listing-search-verticals.ts
 * @description Web side of the venue / experience AI search registry (HOS-3049).
 *
 * The API emits, per turn, the query params of the vertical's public list
 * endpoint. This registry turns them into the URL of the vertical's listing
 * page with the same filters applied, plus the copy keys of the panel. One
 * entry per vertical; shared components never branch on the vertical name.
 */

import {
    type AiListingSearchFiltersEvent,
    type AiListingSearchVertical,
    VENUE_BUSINESS_LINE_VALUES
} from '@repo/schemas';
import { canonicalizeFacetValues } from '@/lib/filters/canonical-facet-order';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { buildVenueBusinessLineCollectionPath } from '@/lib/venue/business-line-collection';

/** Params of one `filters` event. */
type ListingParams = AiListingSearchFiltersEvent['params'];

/** Input of {@link ListingSearchWebVertical.buildResultsHref} (RO-RO). */
export interface BuildResultsHrefInput {
    readonly locale: SupportedLocale;
    readonly params: ListingParams;
}

/** Copy keys (and Spanish fallbacks) of the panel for one vertical. */
export interface ListingSearchCopy {
    readonly key: string;
    readonly fallback: string;
}

/** One vertical of the listing AI search, as the web sees it. */
export interface ListingSearchWebVertical {
    /** Composer / entry placeholder. */
    readonly placeholder: ListingSearchCopy;
    /** Text above the example chips before the first turn. */
    readonly emptyState: ListingSearchCopy;
    /** Example queries offered before the first turn. */
    readonly examples: readonly ListingSearchCopy[];
    /** Label of the "see results" link. */
    readonly seeResults: ListingSearchCopy;
    /**
     * Builds the listing page URL with the turn's filters applied.
     *
     * @param input - See {@link BuildResultsHrefInput}.
     * @returns A same-origin, locale-prefixed href.
     */
    readonly buildResultsHref: (input: BuildResultsHrefInput) => string;
}

/** Centavos per peso: the API params carry centavos, the listing URL pesos. */
const CENTAVOS_PER_PESO = 100;

/**
 * Serializes params as the listing pages read them: arrays comma-joined in the
 * canonical facet order (HOS-524, one URL per selection), everything else
 * stringified, empty values dropped.
 *
 * @param input.params - The params to write.
 * @returns The query string, without `?`.
 */
function toQueryString(input: { readonly params: ListingParams }): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(input.params)) {
        const text = Array.isArray(value)
            ? canonicalizeFacetValues({ values: value }).join(',')
            : String(value);
        if (text !== '') search.set(key, text);
    }
    return search.toString();
}

/** Joins a path and a query string. */
function withQuery(input: { readonly path: string; readonly query: string }): string {
    return input.query === '' ? input.path : `${input.path}?${input.query}`;
}

/**
 * Venue results URL. A business line is a path segment on the web
 * (`/comer-y-salir/rubro/<slug>/`), never a query param, so it moves from the
 * params into the path; everything else is read by both venue listing pages.
 */
function buildVenueResultsHref({ locale, params }: BuildResultsHrefInput): string {
    const { businessLine, ...rest } = params;
    const line = VENUE_BUSINESS_LINE_VALUES.find((value) => value === businessLine);
    const path =
        line === undefined
            ? buildUrl({ locale, path: 'comer-y-salir' })
            : buildVenueBusinessLineCollectionPath({ locale, businessLine: line });
    return withQuery({ path, query: toQueryString({ params: rest }) });
}

/**
 * Experience results URL. The listing URL carries prices in pesos (the
 * slider's unit, HOS-3052), so the centavo params are converted back.
 */
function buildExperienceResultsHref({ locale, params }: BuildResultsHrefInput): string {
    const query: Record<string, ListingParams[string]> = { ...params };
    for (const key of ['minPrice', 'maxPrice'] as const) {
        const value = params[key];
        if (typeof value === 'number') query[key] = Math.round(value / CENTAVOS_PER_PESO);
    }
    return withQuery({
        path: buildUrl({ locale, path: 'experiencias' }),
        query: toQueryString({ params: query })
    });
}

/** Vertical → web config. */
export const LISTING_SEARCH_WEB_VERTICALS: Readonly<
    Record<AiListingSearchVertical, ListingSearchWebVertical>
> = {
    venue: {
        placeholder: {
            key: 'aiSearch.listing.venue.placeholder',
            fallback: 'Ej.: parrilla en Colón con opciones sin TACC'
        },
        emptyState: {
            key: 'aiSearch.listing.venue.emptyState',
            fallback: 'Contame qué tenés ganas de comer o dónde querés salir y te ayudo a buscarlo.'
        },
        examples: [
            { key: 'aiSearch.listing.venue.example1', fallback: 'Una parrilla económica en Colón' },
            { key: 'aiSearch.listing.venue.example2', fallback: 'Un bar para tomar algo de noche' },
            { key: 'aiSearch.listing.venue.example3', fallback: 'Dónde comer sin TACC' }
        ],
        seeResults: {
            key: 'aiSearch.listing.venue.seeResults',
            fallback: 'Ver resultados en Comer y salir'
        },
        buildResultsHref: buildVenueResultsHref
    },
    experience: {
        placeholder: {
            key: 'aiSearch.listing.experience.placeholder',
            fallback: 'Ej.: paseo en lancha hasta 20 mil pesos'
        },
        emptyState: {
            key: 'aiSearch.listing.experience.emptyState',
            fallback: 'Contame qué querés hacer y te ayudo a encontrar la experiencia ideal.'
        },
        examples: [
            {
                key: 'aiSearch.listing.experience.example1',
                fallback: 'Un paseo en lancha por el río'
            },
            { key: 'aiSearch.listing.experience.example2', fallback: 'Alquiler de kayak en Colón' },
            {
                key: 'aiSearch.listing.experience.example3',
                fallback: 'Excursiones de menos de 20 mil pesos'
            }
        ],
        seeResults: {
            key: 'aiSearch.listing.experience.seeResults',
            fallback: 'Ver resultados en Experiencias'
        },
        buildResultsHref: buildExperienceResultsHref
    }
};
