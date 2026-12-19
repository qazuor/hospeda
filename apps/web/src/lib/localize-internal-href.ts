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

/**
 * First path segments of the localized route tree (`src/pages/[lang]/*`).
 *
 * A prefix-less internal link (`/alojamientos/x/`) whose first segment is one
 * of these is a localized route that lost its prefix; any other prefix-less path
 * (`/api/...`, `/_astro/...`, `/go/...`, `/favicon.ico`) is not a localized
 * route and is left alone. `test/lib/localize-internal-href.test.ts` keeps this
 * list equal to the directories on disk, so a new route family cannot be missed.
 * Redirect-only families (a retired URL whose page is a single 301) are left
 * out: a prefix-less link to one still reaches its target through the redirect.
 */
export const LOCALIZED_ROUTE_SEGMENTS = [
    'acceso-denegado',
    'alojamientos',
    'auth',
    'autores',
    'beneficios',
    'colaborar',
    'comer-y-salir',
    'contacto',
    'correos',
    'destinos',
    'eventos',
    'experiencias',
    'feedback',
    'funcionalidades',
    'guest',
    'integraciones',
    'legal',
    'mi-cuenta',
    'newsletter',
    'nosotros',
    'partners',
    'planes',
    'preguntas-frecuentes',
    'presentacion',
    'promociones',
    'publicaciones',
    'publicar',
    'publicar-experiencia',
    'sumate',
    'suscriptores'
] as const;

/**
 * Public origins of the site, treated as internal in addition to the page's own
 * `siteOrigin`. Content authored on staging can carry staging links and content
 * authored in production carries production links; both are the same site.
 */
export const HOSPEDA_PUBLIC_ORIGINS = [
    'https://hospeda.com.ar',
    'https://www.hospeda.com.ar',
    'https://staging.hospeda.com.ar'
] as const;

const LOCALE_PREFIX_REGEX = new RegExp(`^/(?:${SUPPORTED_LOCALES.join('|')})(?=/|$)`);
const SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i;
const LOCALIZED_SEGMENT_SET: ReadonlySet<string> = new Set(LOCALIZED_ROUTE_SEGMENTS);

/**
 * Returns the pathname re-pointed at `locale`, or `null` when the pathname is
 * not a localized route (so the caller keeps the original href untouched).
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
    const firstSegment = pathname.split('/')[1] ?? '';
    if (LOCALIZED_SEGMENT_SET.has(firstSegment)) {
        return `/${locale}${pathname}`;
    }
    return null;
}

/** Origins considered "this site": the page origin plus the public ones. */
function internalOrigins({ siteOrigin }: { readonly siteOrigin?: string }): ReadonlySet<string> {
    const origins = new Set<string>(HOSPEDA_PUBLIC_ORIGINS);
    if (siteOrigin) {
        try {
            origins.add(new URL(siteOrigin).origin);
        } catch {
            // An unparsable origin adds nothing; the public origins still apply.
        }
    }
    return origins;
}

/**
 * Rewrites an internal link to the page's locale.
 *
 * Rewritten:
 * - `/es/...`, `/en/...`, `/pt/...` (and the bare `/es`) → `/{locale}/...`
 * - a prefix-less localized route (`/alojamientos/x/`) → `/{locale}/alojamientos/x/`
 * - an absolute or protocol-relative URL on the site origin, staging or
 *   production (`https://hospeda.com.ar/es/x/`) → same origin, `/{locale}/x/`
 *
 * Query string and fragment are preserved. Untouched: external URLs,
 * `mailto:`/`tel:`, in-page anchors (`#x`), query-only hrefs, document-relative
 * paths (`foo/`, `./foo`), and site paths that are not localized routes
 * (`/api/...`, `/_astro/...`, `/go/...`, media files).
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
 * localizeInternalHref({ href: 'https://example.com/es/x', locale: 'pt' });
 * // 'https://example.com/es/x' (external, untouched)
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
    if (!href || href.startsWith('#') || href.startsWith('?')) {
        return href;
    }

    const isProtocolRelative = href.startsWith('//');
    if (isProtocolRelative || SCHEME_REGEX.test(href)) {
        let url: URL;
        try {
            url = new URL(isProtocolRelative ? `https:${href}` : href);
        } catch {
            return href;
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return href;
        }
        if (!internalOrigins({ siteOrigin }).has(url.origin)) {
            return href;
        }
        const pathname = localizePathname({ pathname: url.pathname, locale });
        if (pathname === null) {
            return href;
        }
        url.pathname = pathname;
        return isProtocolRelative ? url.href.slice('https:'.length) : url.href;
    }

    if (!href.startsWith('/')) {
        return href;
    }

    const suffixStart = href.search(/[?#]/);
    const rawPathname = suffixStart === -1 ? href : href.slice(0, suffixStart);
    const suffix = suffixStart === -1 ? '' : href.slice(suffixStart);
    const pathname = localizePathname({ pathname: rawPathname, locale });
    return pathname === null ? href : `${pathname}${suffix}`;
}
