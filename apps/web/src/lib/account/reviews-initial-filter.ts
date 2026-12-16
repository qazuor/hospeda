/**
 * @file reviews-initial-filter.ts
 * @description The filter the received-reviews panel of a venue or experience opens with
 * (HOS-3117). The «reseñas por responder» pending item links to
 * `/mi-cuenta/comercio/<vertical>/resenas/?filtro=sin-responder`, so the page reads the
 * REAL query string and hands the result to the panel.
 *
 * Pure: no `Astro`, no session read.
 */

import type { ListingReviewsFilter } from '@/components/account/ListingReviewsPanel.client';

/** Value of the `filtro` query parameter that asks for the unanswered reviews. */
export const UNANSWERED_FILTER_PARAM = 'sin-responder';

/**
 * Reads the initial panel filter from the request URL.
 *
 * @param input.url - The request URL (`Astro.url`).
 * @returns `unanswered` for `?filtro=sin-responder`, `all` for anything else.
 */
export function readReviewsInitialFilter({ url }: { readonly url: URL }): ListingReviewsFilter {
    return url.searchParams.get('filtro') === UNANSWERED_FILTER_PARAM ? 'unanswered' : 'all';
}
