/**
 * @file listing-badge-canonical.ts
 * @description Server-side half of the badge (HOS-3095): the canonical public
 * URL a listing's badge links to.
 *
 * It reuses the two builders the rest of the site already trusts, so the badge
 * can never point somewhere the sitemap does not:
 *
 * - {@link ENTITY_PUBLIC_PATHS}: the per-entity path map the sitemap and
 *   IndexNow share;
 * - {@link buildCanonicalUrl}: the configured public origin, never the request's.
 *
 * The locale is the market default (`es`, also every listing's `x-default`):
 * the badge text is Spanish, so it sends people to the Spanish page.
 *
 * Kept apart from `listing-badge.ts` because the path map pulls the sitemap
 * module and its cache helpers, which have no business in a browser bundle.
 *
 * @module lib/badge/listing-badge-canonical
 */

import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { SITEMAP_DEFAULT_LOCALE_PREFIX } from '@/lib/seo/sitemap-xml';

/** The three verticals whose listings get a badge. */
export type ListingBadgeVertical = 'accommodation' | 'venue' | 'experience';

/**
 * Builds the canonical absolute URL of a listing's public page.
 *
 * @param input - Input parameters.
 * @param input.siteUrl - The configured public site URL (`getSiteUrl()`).
 * @param input.vertical - The listing's vertical.
 * @param input.slug - The listing's slug (percent-encoded here).
 * @returns E.g. `https://hospeda.com.ar/es/comer-y-salir/la-parrilla/`.
 */
export function buildListingCanonicalUrl(input: {
    readonly siteUrl: string;
    readonly vertical: ListingBadgeVertical;
    readonly slug: string;
}): string {
    const path = `${SITEMAP_DEFAULT_LOCALE_PREFIX}${ENTITY_PUBLIC_PATHS[input.vertical](
        encodeURIComponent(input.slug)
    )}`;
    return buildCanonicalUrl({ path, siteUrl: input.siteUrl });
}
