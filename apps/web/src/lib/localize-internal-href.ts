/**
 * @file localize-internal-href.ts
 * @description Rewrites an internal link so it points to the locale of the page
 * it is rendered on (HOS-3171).
 *
 * Owner rule (2026-12-19): an internal link always points to the SAME locale as
 * the page it is on. The language changes only through the language selector
 * and the hreflang/alternate tags, never through a link in the content. Rich
 * bodies translated by HOS-3097 still carry the links their Spanish author
 * wrote (`/es/...`, `https://hospeda.com.ar/es/...`, or a prefix-less
 * `/alojamientos/...` that the middleware 301s to Spanish), so a pt reader who
 * clicks one lands in Spanish. This helper is applied at render time, inside
 * `sanitizeHtml`, so stored content is never edited.
 *
 * Route segments are identical across locales (`/es/alojamientos/` and
 * `/pt/alojamientos/` are the same route under `src/pages/[lang]/`), so only the
 * locale prefix changes: there is no per-locale slug map to consult.
 *
 * Pure on purpose: the page locale and the site origin are injected.
 */

import { SUPPORTED_LOCALES, type SupportedLocale } from './i18n';
import { NON_SITEMAP_STATIC_PAGES, STATIC_SITEMAP_PAGES } from './seo/static-sitemap-pages';

/** First segment of a locale-agnostic path (`/planes/x/` → `planes`). */
function firstSegment({ path }: { readonly path: string }): string {
    return path.split('/')[1] ?? '';
}

/**
 * First path segments of the localized route tree (`src/pages/[lang]/*`).
 *
 * Derived from the static-page classification (`STATIC_SITEMAP_PAGES` +
 * `NON_SITEMAP_STATIC_PAGES`), which `static-sitemap-pages.guard.test.ts` keeps
 * complete against the `.astro` files on disk. Deriving it (instead of spelling
 * the list here) is what lets redirect-only families — retired URLs whose page
 * is a single 301 — be localized too without this file naming retired words.
 * `test/lib/localize-internal-href.test.ts` asserts the set equals the route
 * directories on disk.
 *
 * A prefix-less internal link (`/alojamientos/x/`) whose first segment is one
 * of these is a localized route that lost its prefix; any other prefix-less path
 * (`/api/...`, `/_astro/...`, `/go/...`, `/favicon.ico`) is left alone.
 */
export const LOCALIZED_ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
    ...[...STATIC_SITEMAP_PAGES.map(({ path }) => path), ...Object.keys(NON_SITEMAP_STATIC_PAGES)]
        .map((path) => firstSegment({ path }))
        .filter((segment) => segment !== ''),
    // Families the static-page classification does not cover (dynamic-only,
    // or excluded from it by `isExcludedSitemapPage`).
    'auth',
    'autores',
    'feedback',
    'grupo',
    'mi-cuenta',
    'presentacion'
]);

/** Production hosts: links to them stay absolute, only the locale changes. */
const PRODUCTION_HOSTS: ReadonlySet<string> = new Set(['hospeda.com.ar', 'www.hospeda.com.ar']);

/**
 * Staging host: a link to it inside content becomes a RELATIVE path, so content
 * authored or pasted on staging never sends a production reader to staging.
 */
const STAGING_HOST = 'staging.hospeda.com.ar';

/** Hosts of the site, over http or https, treated as internal. */
export const HOSPEDA_PUBLIC_HOSTS: readonly string[] = [...PRODUCTION_HOSTS, STAGING_HOST];

const LOCALE_PREFIX_REGEX = new RegExp(`^/(?:${SUPPORTED_LOCALES.join('|')})(?=/|$)`, 'i');
const SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Returns the pathname re-pointed at `locale`, or `null` when the pathname is
 * not a localized route (so the caller keeps the original href untouched).
 * The result always starts with `/{locale}`, so it can never be read as a
 * protocol-relative URL.
 */
function localizePathname({
    pathname,
    locale
}: {
    readonly pathname: string;
    readonly locale: SupportedLocale;
}): string | null {
    if (LOCALE_PREFIX_REGEX.test(pathname)) {
        return pathname.replace(LOCALE_PREFIX_REGEX, `/${locale}`);
    }
    if (LOCALIZED_ROUTE_SEGMENTS.has(firstSegment({ path: pathname }))) {
        return `/${locale}${pathname}`;
    }
    return null;
}

/** True when `url` points at this site: a public host, or the page's own origin. */
function isInternalUrl({
    url,
    siteOrigin
}: {
    readonly url: URL;
    readonly siteOrigin?: string;
}): boolean {
    if (HOSPEDA_PUBLIC_HOSTS.includes(url.hostname) && url.port === '') {
        return true;
    }
    if (!siteOrigin) return false;
    try {
        return new URL(siteOrigin).origin === url.origin;
    } catch {
        return false;
    }
}

/**
 * Rewrites an internal link to the page's locale.
 *
 * Rewritten:
 * - `/es/...`, `/en/...`, `/pt/...` (any case, and the bare `/es`) → `/{locale}/...`
 * - a prefix-less localized route (`/alojamientos/x/`) → `/{locale}/alojamientos/x/`
 * - an absolute or protocol-relative http(s) URL on the production hosts or the
 *   page's own origin → same URL, `/{locale}/...`
 * - an absolute URL on the staging host → RELATIVE `/{locale}/...` (never
 *   send a reader to staging)
 *
 * Query string and fragment are preserved; surrounding whitespace is dropped
 * from a rewritten href. Untouched: external URLs (including userinfo tricks
 * such as `https://hospeda.com.ar@evil.com/`), `mailto:`/`tel:`/`javascript:`,
 * in-page anchors (`#x`), query-only hrefs, document-relative paths, and site
 * paths that are not localized routes (`/api/...`, `/_astro/...`, `/go/...`).
 *
 * @param params.href - The link target as authored.
 * @param params.locale - The locale of the page the link is rendered on.
 * @param params.siteOrigin - The page's site origin (optional; may be empty).
 * @returns The href, re-pointed at `locale` when it is an internal localized link.
 *
 * @example
 * ```ts
 * localizeInternalHref({ href: '/es/destinos/colon/#playas', locale: 'pt' });
 * // '/pt/destinos/colon/#playas'
 * localizeInternalHref({ href: 'https://staging.hospeda.com.ar/es/x/', locale: 'en' });
 * // '/en/x/'
 * ```
 */
export function localizeInternalHref({
    href,
    locale,
    siteOrigin
}: {
    readonly href: string;
    readonly locale: SupportedLocale;
    readonly siteOrigin?: string;
}): string {
    const trimmed = href.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('?')) {
        return href;
    }

    const isProtocolRelative = trimmed.startsWith('//');
    if (isProtocolRelative || SCHEME_REGEX.test(trimmed)) {
        let url: URL;
        try {
            url = new URL(isProtocolRelative ? `https:${trimmed}` : trimmed);
        } catch {
            return href;
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return href;
        }
        if (url.username !== '' || url.password !== '') {
            return href;
        }
        if (!isInternalUrl({ url, siteOrigin })) {
            return href;
        }
        const pathname = localizePathname({ pathname: url.pathname, locale });
        if (pathname === null) {
            return href;
        }
        if (url.hostname === STAGING_HOST) {
            return `${pathname}${url.search}${url.hash}`;
        }
        url.pathname = pathname;
        return isProtocolRelative ? url.href.slice(url.protocol.length) : url.href;
    }

    if (!trimmed.startsWith('/')) {
        return href;
    }

    const suffixStart = trimmed.search(/[?#]/);
    const rawPathname = suffixStart === -1 ? trimmed : trimmed.slice(0, suffixStart);
    const suffix = suffixStart === -1 ? '' : trimmed.slice(suffixStart);
    const pathname = localizePathname({ pathname: rawPathname, locale });
    return pathname === null ? href : `${pathname}${suffix}`;
}
