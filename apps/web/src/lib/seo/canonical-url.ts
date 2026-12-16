/**
 * @file canonical-url.ts
 * @description The single builder for absolute public URLs that go into
 * structured data (JSON-LD) and other crawler-facing metadata (HOS-3078).
 *
 * Why this exists: behind the Coolify/Cloudflare proxy `Astro.url` is
 * `http://localhost:4321/...`, so any URL derived from `Astro.url.href` or
 * `Astro.url.origin` leaks a development address to Google. Pages already
 * build `<link rel="canonical">` from the configured public site URL
 * (`getSiteUrl()`); JSON-LD must use the same origin, which is what this does.
 *
 * Pure on purpose: the origin is injected, so it is testable without env.
 */

/**
 * Builds the canonical absolute URL for a site-relative path.
 *
 * - The origin always comes from `siteUrl`, never from the request.
 * - A query string and a fragment are dropped (a canonical never has them).
 * - Runs of slashes in the path collapse to one, so a trailing-slash origin
 *   joined to a leading-slash path cannot produce `//`.
 * - A path that already carries an origin is reduced to its pathname, so a
 *   caller that passes `http://localhost:4321/es/x/` still gets the public host.
 *
 * @param params.path - Site-relative path (`/es/alojamientos/x/`) or an absolute URL whose pathname is wanted.
 * @param params.siteUrl - The configured public site URL (`getSiteUrl()`).
 * @returns The absolute canonical URL.
 */
export function buildCanonicalUrl({
    path,
    siteUrl
}: {
    readonly path: string;
    readonly siteUrl: string;
}): string {
    const base = new URL(siteUrl);
    const pathname = /^[a-z][a-z0-9+.-]*:\/\//i.test(path)
        ? new URL(path).pathname
        : (path.split(/[?#]/)[0] ?? '');
    const collapsed = `/${pathname}`.replace(/\/{2,}/g, '/');
    return new URL(collapsed, base.origin).href;
}

/**
 * Returns the origin (no trailing slash) of the configured public site URL.
 * For code that appends its own path segments to the origin.
 *
 * @param params.siteUrl - The configured public site URL.
 * @returns `https://host` with no trailing slash.
 */
export function buildSiteOrigin({ siteUrl }: { readonly siteUrl: string }): string {
    return new URL(siteUrl).origin;
}
