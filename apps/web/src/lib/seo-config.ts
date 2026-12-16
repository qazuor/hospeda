/**
 * Shared SEO configuration constants.
 *
 * This module is the single source of truth for path prefixes that must be
 * excluded from the sitemap AND disallowed in robots.txt: `src/pages/robots.txt.ts`
 * emits them as `Disallow:` directives, and the static-sitemap drift guard
 * uses {@link isExcludedSitemapPage} to skip them when checking that every
 * page has been classified.
 *
 * The shared entries omit the locale; each consumer is responsible for how it
 * matches localized URLs.
 *
 * The file must remain pure — no Astro runtime APIs, no `import.meta.env`, no
 * side-effects.
 */

/**
 * URL path prefixes that are excluded from the sitemap and must not be
 * indexed by search engines.
 *
 * The sitemap filter checks for these paths anywhere in the pathname. Robots
 * matches from the root, so the endpoint prepends `/*` to each entry to cover
 * its locale-prefixed routes. The leading `/` is mandatory.
 */
export const SITEMAP_EXCLUDED_PATHS = [
    '/auth/',
    '/mi-cuenta/',
    '/feedback/',
    // HOS-978: omit the commercial presentations from the sitemap so they
    // do not compete with the corresponding public landing pages in search.
    '/presentacion/'
] as const;

/** Inferred union type of all excluded path prefixes. */
export type SitemapExcludedPath = (typeof SITEMAP_EXCLUDED_PATHS)[number];

/**
 * Decide whether a page must be omitted from the sitemap.
 *
 * Excludes the bare root `/` (it 301-redirects to `/es/`, which is listed
 * separately) and any page under a {@link SITEMAP_EXCLUDED_PATHS} prefix.
 *
 * @param pathname - URL pathname to test
 * @returns `true` when the page must NOT appear in the sitemap
 */
export function isExcludedSitemapPage(pathname: string): boolean {
    if (pathname === '/') {
        return true;
    }
    return SITEMAP_EXCLUDED_PATHS.some((pattern) => pathname.includes(pattern));
}
