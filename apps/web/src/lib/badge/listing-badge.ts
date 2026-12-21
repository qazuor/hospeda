/**
 * @file listing-badge.ts
 * @description The «Encontranos en Hospeda» badge an owner embeds on their own
 * website (HOS-3095): which images exist, where they live, and the HTML
 * snippet that links the badge to the listing.
 *
 * ## Why this is a backlink, and what that rules out
 *
 * The point of the badge is a plain, crawlable link from the owner's site to
 * the listing's canonical page. So the snippet is a bare `<a href>` around an
 * `<img>`:
 *
 * - NO `rel` at all. `nofollow`, `sponsored` or `ugc` would tell search engines
 *   to ignore the link, which is the opposite of the feature.
 * - NO `target="_blank"`, so no `rel="noopener"` is needed either.
 * - NO script. Website builders (WordPress, Wix) strip or sandbox scripts, and
 *   a script-free snippet works everywhere an HTML block is accepted.
 *
 * ## The link target
 *
 * The listing's CANONICAL public URL, resolved on the server by
 * `listing-badge-canonical.ts` (it needs the sitemap's path map, which must not
 * ship to the browser) and handed to this module as `listingUrl`.
 *
 * UTM parameters are appended so Umami can attribute the click to the badge
 * and to the variant that was embedded. The canonical tag of the landing page
 * drops the query, so the UTM never creates a duplicate URL in the index.
 *
 * ## The images
 *
 * Static SVGs under `apps/web/public/badge/`, one per theme and size. They
 * compose the owner's isotipo (verbatim path data from
 * `apps/api/src/utils/qr-hospeda-isotipo.ts`) with the badge text, painted with
 * the hex-resolved brand tokens of `@repo/design-tokens`.
 * `test/brand/listing-badge-svgs.test.ts` fails when either drifts.
 *
 * Each SVG has a PNG next to it, at {@link LISTING_BADGE_PNG_SCALE}x, for
 * builders that only take an uploaded image (HOS-3190). The panel offers it as
 * a download; `test/brand/listing-badge-pngs.test.ts` checks the six files.
 *
 * @module lib/badge/listing-badge
 */

import { BADGE_CAMPAIGN, withUtm } from '@repo/analytics';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';

/** The three verticals whose listings get a badge page. */
export type ListingBadgePageVertical = 'accommodation' | 'venue' | 'experience';

/** Last path segment of the badge page, under the listing's own prefix. */
export const LISTING_BADGE_PAGE_SEGMENT = 'badge';

/**
 * Builds the locale-less path of a listing's badge page (feed it to `buildUrl`).
 * Same prefix as the listing's editor and QR page.
 *
 * @param input - Input parameters.
 * @param input.vertical - The listing's vertical.
 * @param input.listingId - The listing's id.
 * @returns E.g. `mi-cuenta/comercio/venue/abc/badge`.
 */
export function buildListingBadgePagePath(input: {
    readonly vertical: ListingBadgePageVertical;
    readonly listingId: string;
}): string {
    const id = encodeURIComponent(input.listingId);
    const base: Readonly<Record<ListingBadgePageVertical, string>> = {
        accommodation: `mi-cuenta/propiedades/${id}`,
        venue: `mi-cuenta/comercio/venue/${id}`,
        experience: `mi-cuenta/comercio/experience/${id}`
    };
    return `${base[input.vertical]}/${LISTING_BADGE_PAGE_SEGMENT}`;
}

/** Colour schemes the badge ships in: `light` for light pages, `dark` for dark ones. */
export const LISTING_BADGE_THEMES = ['light', 'dark'] as const;

/** One badge colour scheme. */
export type ListingBadgeTheme = (typeof LISTING_BADGE_THEMES)[number];

/** Pixel dimensions of one badge size. */
export interface ListingBadgeDimensions {
    readonly width: number;
    readonly height: number;
}

/**
 * The badge sizes, smallest first. Every size draws the same artwork (one
 * `viewBox`, {@link LISTING_BADGE_VIEWBOX}); only the intrinsic `width` and
 * `height` differ, so the snippet reserves the right box before the image loads.
 */
export const LISTING_BADGE_SIZES = {
    sm: { width: 138, height: 48 },
    md: { width: 184, height: 64 },
    lg: { width: 230, height: 80 }
} as const satisfies Readonly<Record<string, ListingBadgeDimensions>>;

/** One badge size. */
export type ListingBadgeSize = keyof typeof LISTING_BADGE_SIZES;

/** The size ids in display order. */
export const LISTING_BADGE_SIZE_IDS: readonly ListingBadgeSize[] = ['sm', 'md', 'lg'];

/** Coordinate box every badge SVG is drawn in (the `md` size at 1:1). */
export const LISTING_BADGE_VIEWBOX: ListingBadgeDimensions = LISTING_BADGE_SIZES.md;

/** The variant an owner sees first. */
export const LISTING_BADGE_DEFAULT_VARIANT = {
    theme: 'light',
    size: 'md'
} as const satisfies { readonly theme: ListingBadgeTheme; readonly size: ListingBadgeSize };

/**
 * The words painted INTO the image, and therefore its `alt` text.
 *
 * Not an i18n string on purpose: it is part of the artwork, which is Spanish
 * in every locale, and the alt must say exactly what the image shows. The
 * portal's own copy around it goes through `@repo/i18n`.
 */
export const LISTING_BADGE_TEXT = 'Encontranos en Hospeda';

/** Public folder (under the site origin) that serves the badge images. */
export const LISTING_BADGE_PUBLIC_DIR = '/badge';

/** One badge variant: a theme at a size. */
export interface ListingBadgeVariant {
    readonly theme: ListingBadgeTheme;
    readonly size: ListingBadgeSize;
}

/**
 * The id of a variant, used both in the image filename and as `utm_content`.
 *
 * @param input - The variant.
 * @returns E.g. `light-md`.
 */
export function buildListingBadgeVariantId(input: ListingBadgeVariant): string {
    return `${input.theme}-${input.size}`;
}

/**
 * Site-relative path of one badge image.
 *
 * @param input - The variant.
 * @returns E.g. `/badge/hospeda-badge-light-md.svg`.
 */
export function buildListingBadgeImagePath(input: ListingBadgeVariant): string {
    return `${LISTING_BADGE_PUBLIC_DIR}/hospeda-badge-${buildListingBadgeVariantId(input)}.svg`;
}

/**
 * How many image pixels the PNG export carries per CSS pixel of
 * {@link LISTING_BADGE_SIZES} (HOS-3190): 2x, so the uploaded image stays
 * crisp on high-density screens when shown at its intrinsic size.
 */
export const LISTING_BADGE_PNG_SCALE = 2;

/**
 * Filename of one badge PNG, both on disk (next to its SVG) and as the name
 * the browser saves it under when the owner downloads it (HOS-3190).
 *
 * The PNGs are rasterised from the SVGs by `scripts/generate-badge-pngs.sh`.
 * They exist for website builders that take no HTML (Wix, for one): the owner
 * uploads the image and links it by hand. The snippet keeps using the SVG.
 *
 * @param input - The variant.
 * @returns E.g. `hospeda-badge-dark-sm.png`.
 */
export function buildListingBadgePngFilename(input: ListingBadgeVariant): string {
    return `hospeda-badge-${buildListingBadgeVariantId(input)}.png`;
}

/**
 * Site-relative path of one badge PNG (HOS-3190).
 *
 * @param input - The variant.
 * @returns E.g. `/badge/hospeda-badge-light-md.png`.
 */
export function buildListingBadgePngPath(input: ListingBadgeVariant): string {
    return `${LISTING_BADGE_PUBLIC_DIR}/${buildListingBadgePngFilename(input)}`;
}

/**
 * Escapes a value for a double-quoted HTML attribute.
 *
 * `&` goes first so the entities the other replacements introduce are not
 * escaped twice. The single quote is escaped too, so the value stays safe if
 * a website builder re-quotes the attribute with `'`.
 *
 * @param input - Input parameters.
 * @param input.value - Raw attribute value.
 * @returns The value, safe inside `"…"` or `'…'`.
 */
export function escapeHtmlAttribute(input: { readonly value: string }): string {
    return input.value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * The URL the badge links to: the listing's canonical public page plus the
 * badge UTM parameters, built through `withUtm` and the closed vocabulary of
 * `@repo/analytics` (`badge` / `referral` / `hospeda-badge`, the variant as
 * `utm_content`). Any query or fragment already on `listingUrl` is dropped
 * first, so the link always lands on the canonical page.
 *
 * @param input - Input parameters.
 * @param input.listingUrl - The listing's canonical absolute URL.
 * @param input.variant - The embedded variant, sent as `utm_content`.
 * @returns E.g. `https://hospeda.com.ar/es/alojamientos/x/?utm_source=badge&…&utm_content=light-md`.
 */
export function buildListingBadgeTargetUrl(input: {
    readonly listingUrl: string;
    readonly variant: ListingBadgeVariant;
}): string {
    const url = new URL(input.listingUrl);
    url.search = '';
    url.hash = '';
    return withUtm({
        url: url.href,
        source: 'badge',
        medium: 'referral',
        campaign: BADGE_CAMPAIGN,
        content: buildListingBadgeVariantId(input.variant)
    });
}

/**
 * Absolute URL of one badge image, on the configured public origin.
 *
 * @param input - Input parameters.
 * @param input.siteUrl - The configured public site URL.
 * @param input.variant - The variant.
 * @returns E.g. `https://hospeda.com.ar/badge/hospeda-badge-dark-sm.svg`.
 */
export function buildListingBadgeImageUrl(input: {
    readonly siteUrl: string;
    readonly variant: ListingBadgeVariant;
}): string {
    return buildCanonicalUrl({
        path: buildListingBadgeImagePath(input.variant),
        siteUrl: input.siteUrl
    });
}

/**
 * The HTML an owner pastes on their website: a dofollow link to the listing's
 * canonical page wrapping the badge image. One line, so a builder that
 * collapses whitespace cannot break it.
 *
 * @param input - Input parameters.
 * @param input.siteUrl - The configured public site URL (serves the image).
 * @param input.listingUrl - The listing's canonical absolute URL.
 * @param input.variant - The chosen theme and size.
 * @returns The snippet, every attribute value escaped.
 *
 * @example
 * ```ts
 * buildListingBadgeSnippet({ siteUrl, listingUrl, variant: { theme: 'dark', size: 'sm' } });
 * // <a href="https://…/es/comer-y-salir/la-parrilla/?utm_source=badge&amp;…"><img src="https://…/badge/hospeda-badge-dark-sm.svg" …></a>
 * ```
 */
export function buildListingBadgeSnippet(input: {
    readonly siteUrl: string;
    readonly listingUrl: string;
    readonly variant: ListingBadgeVariant;
}): string {
    const href = buildListingBadgeTargetUrl(input);
    const src = buildListingBadgeImageUrl({ siteUrl: input.siteUrl, variant: input.variant });
    const { width, height } = LISTING_BADGE_SIZES[input.variant.size];
    const attr = (value: string): string => escapeHtmlAttribute({ value });
    return (
        `<a href="${attr(href)}" title="${attr(LISTING_BADGE_TEXT)}">` +
        `<img src="${attr(src)}" alt="${attr(LISTING_BADGE_TEXT)}" lang="es" width="${width}" height="${height}" loading="lazy" style="border:0">` +
        '</a>'
    );
}
