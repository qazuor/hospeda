/**
 * @file markdown-export/markdown-routes.ts
 * @description URLs of the Markdown twins and the `Accept: text/markdown`
 * negotiation on the HTML detail URLs (HOS-962).
 *
 * ## Two ways in, one renderer
 *
 * - `GET /{lang}/{segment}/{slug}.md` is served by the `[slug].md.ts`
 *   endpoints. It is the ONLY URL that returns Markdown.
 * - `GET /{lang}/{segment}/{slug}/` with `Accept: text/markdown` (preferred over
 *   `text/html`) answers `303 See Other` to that `.md` URL, with
 *   `Vary: Accept` and `Cache-Control: private, no-store`.
 *
 * ## Why a redirect and not the Markdown body on the HTML URL
 *
 * Cloudflare does not put `Vary` values into the cache key unless the zone's
 * Cache Rule enables the Vary setting, and Hospeda's rules
 * (`infra/cloudflare/rules/cache-rules.md`) do not. The HTML detail URLs ARE
 * edge-cached (`detail` class). Answering Markdown on them would let the edge
 * store a Markdown body under the HTML URL and hand it to the next browser.
 * The redirect cannot be stored (`no-store`), so a browser can never receive
 * Markdown from the HTML URL, and the Markdown itself is cached under its own
 * URL with the entity's tags. The cost: an agent whose request hits an edge
 * HIT on the HTML URL receives the cached HTML (never the wrong format for a
 * browser, at worst the less convenient one for an agent). The HTML page also
 * advertises the `.md` with `<link rel="alternate" type="text/markdown">`.
 *
 * ## The home (HOS-3146)
 *
 * The locale homes (`/es/`, `/en/`, `/pt/`) negotiate the same way, to
 * `/{lang}/index.md`, for the same reason: the home is the most edge-cached
 * URL of the site (`home` class). Its twin is served by `[lang]/index.md.ts`.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { isValidLocale, SUPPORTED_LOCALES } from '@/lib/i18n';
import type { MarkdownEntityType } from './public-fields';

/**
 * The URL segment of each entity's detail pages and the sibling routes under
 * it whose name is NOT a slug. A test keeps the reserved lists equal to the
 * static entries of `src/pages/[lang]/<segment>/`.
 */
export const MARKDOWN_ENTITY_ROUTES: Readonly<
    Record<MarkdownEntityType, { readonly segment: string; readonly reserved: readonly string[] }>
> = {
    accommodation: {
        segment: 'alojamientos',
        reserved: ['caracteristicas', 'comodidades', 'comparar', 'mapa', 'page', 'tipo']
    },
    venue: { segment: 'comer-y-salir', reserved: ['comparar', 'mapa', 'page', 'rubro'] },
    experience: { segment: 'experiencias', reserved: ['comparar', 'mapa', 'page', 'tipo'] },
    destination: { segment: 'destinos', reserved: ['atraccion', 'lugar', 'mapa', 'page'] },
    event: { segment: 'eventos', reserved: ['agenda', 'categoria', 'en', 'page'] },
    post: { segment: 'publicaciones', reserved: ['categoria', 'etiqueta', 'page'] }
};

/**
 * Exactly the URLs the six `[slug].md.ts` endpoints serve: a supported locale,
 * one of the six detail segments and a lowercase kebab-case slug. Built from
 * {@link SUPPORTED_LOCALES} and {@link MARKDOWN_ENTITY_ROUTES}, so a new locale
 * or segment cannot drift from the endpoints.
 */
const MARKDOWN_TWIN_PATH = new RegExp(
    `^/(?:${SUPPORTED_LOCALES.join('|')})/(?:${Object.values(MARKDOWN_ENTITY_ROUTES)
        .map((route) => route.segment)
        .join('|')})/[a-z0-9]+(?:-[a-z0-9]+)*\\.md$`
);

/**
 * Exactly the URLs `[lang]/index.md.ts` serves: the Markdown twin of a locale
 * home (HOS-3146).
 */
const HOME_MARKDOWN_TWIN_PATH = new RegExp(`^/(?:${SUPPORTED_LOCALES.join('|')})/index\\.md$`);

/**
 * Whether a path is a Markdown twin URL (`/es/alojamientos/casa.md`, or a
 * home's `/es/index.md`).
 *
 * The middleware exempts exactly these from its trailing-slash redirect (an
 * extension route never resolves with a slash) and runs every other step on
 * them. Anything else ending in `.md`, such as `/es/mi-cuenta/x.md`, is an
 * ordinary path and gets no exemption at all.
 *
 * @param params.path - URL pathname.
 * @returns `true` only for a twin URL.
 */
export function isMarkdownTwinPath({ path }: { readonly path: string }): boolean {
    return MARKDOWN_TWIN_PATH.test(path) || HOME_MARKDOWN_TWIN_PATH.test(path);
}

/**
 * Path of a locale home's Markdown twin (HOS-3146).
 *
 * @param params.locale - Locale of the home.
 * @returns `/{locale}/index.md`.
 */
export function buildHomeMarkdownPath({ locale }: { readonly locale: SupportedLocale }): string {
    return `/${locale}/index.md`;
}

/**
 * Recognizes the HTML URL of a locale home (`/es/`, `/en/`, `/pt/`).
 *
 * @param params.path - URL pathname.
 * @returns The home's locale, or `null`.
 */
export function matchMarkdownHomePath({ path }: { readonly path: string }): SupportedLocale | null {
    const match = /^\/([^/]+)\/$/.exec(path);
    const lang = match?.[1] ?? '';
    return isValidLocale(lang) ? lang : null;
}

/** The Markdown media type and the `Content-Type` the twins are served with. */
export const MARKDOWN_CONTENT_TYPE = 'text/markdown; charset=utf-8';

/**
 * Path of an entity's Markdown twin.
 *
 * @param params.entityType - The entity.
 * @param params.locale - Locale of the document.
 * @param params.slug - The entity slug (encoded here).
 * @returns `/{locale}/{segment}/{slug}.md`.
 */
export function buildMarkdownPath({
    entityType,
    locale,
    slug
}: {
    readonly entityType: MarkdownEntityType;
    readonly locale: SupportedLocale;
    readonly slug: string;
}): string {
    return `/${locale}/${MARKDOWN_ENTITY_ROUTES[entityType].segment}/${encodeURIComponent(slug)}.md`;
}

/**
 * Absolute URL of an entity's Markdown twin.
 *
 * @param params.siteUrl - Public site URL (a trailing slash is tolerated).
 * @returns The absolute `.md` URL.
 */
export function buildMarkdownUrl({
    siteUrl,
    ...rest
}: {
    readonly siteUrl: string;
    readonly entityType: MarkdownEntityType;
    readonly locale: SupportedLocale;
    readonly slug: string;
}): string {
    return `${siteUrl.replace(/\/+$/, '')}${buildMarkdownPath(rest)}`;
}

/** A matched HTML detail URL. */
export interface MarkdownDetailMatch {
    readonly entityType: MarkdownEntityType;
    readonly locale: SupportedLocale;
    readonly slug: string;
}

/**
 * Recognizes the HTML URL of a public detail page that has a Markdown twin:
 * `/{lang}/{segment}/{slug}/`, single slug segment, not a reserved sibling.
 * Multi-segment destination paths (`/destinos/entre-rios/colon/`) are not
 * matched; their twin is the single-slug one.
 *
 * @param params.path - URL pathname (still percent-encoded).
 * @returns The match, or `null`.
 */
export function matchMarkdownDetailPath({
    path
}: {
    readonly path: string;
}): MarkdownDetailMatch | null {
    const match = /^\/([^/]+)\/([^/]+)\/([^/]+)\/$/.exec(path);
    if (!match) return null;
    const [, lang = '', segment, rawSlug = ''] = match;
    if (!isValidLocale(lang)) return null;
    let slug: string;
    try {
        slug = decodeURIComponent(rawSlug);
    } catch {
        return null;
    }
    if (slug.includes('.')) return null;
    for (const [entityType, route] of Object.entries(MARKDOWN_ENTITY_ROUTES) as [
        MarkdownEntityType,
        (typeof MARKDOWN_ENTITY_ROUTES)[MarkdownEntityType]
    ][]) {
        if (route.segment !== segment) continue;
        if (route.reserved.includes(slug)) return null;
        return { entityType, locale: lang, slug };
    }
    return null;
}

/** Quality value of a media range in an `Accept` header (0 when absent). */
function qualityOf({ accept, type }: { readonly accept: string; readonly type: string }): number {
    let best = 0;
    for (const part of accept.split(',')) {
        const [rawType = '', ...params] = part.split(';');
        if (rawType.trim().toLowerCase() !== type) continue;
        let q = 1;
        for (const param of params) {
            const [name, value] = param.split('=');
            if (name?.trim().toLowerCase() === 'q') {
                const parsed = Number(value?.trim());
                q = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
            }
        }
        best = Math.max(best, q);
    }
    return best;
}

/**
 * Whether a request asks for Markdown over HTML: `text/markdown` is named
 * explicitly with a quality STRICTLY above `text/html`'s. Wildcards never
 * select Markdown, and a tie keeps HTML, so no browser `Accept` can.
 *
 * @param params.accept - The `Accept` request header (or `null`).
 * @returns `true` when Markdown is preferred.
 *
 * @example
 * prefersMarkdown({ accept: 'text/markdown' }); // true
 * prefersMarkdown({ accept: 'text/markdown, text/html;q=0.9' }); // true
 * prefersMarkdown({ accept: 'text/html,application/xhtml+xml,*\/*;q=0.8' }); // false
 */
export function prefersMarkdown({ accept }: { readonly accept: string | null }): boolean {
    if (!accept) return false;
    const markdown = qualityOf({ accept, type: 'text/markdown' });
    if (markdown === 0) return false;
    return markdown > qualityOf({ accept, type: 'text/html' });
}

/**
 * The `303` an HTML detail URL or a locale home answers to a request that
 * prefers Markdown, or `null` when the request does not (see the file header
 * for why it is a redirect).
 *
 * @param params.method - Request method; only `GET`/`HEAD` negotiate.
 * @param params.path - URL pathname.
 * @param params.accept - `Accept` request header.
 * @returns The redirect response, or `null`.
 */
export function negotiateMarkdownRedirect({
    method,
    path,
    accept
}: {
    readonly method: string;
    readonly path: string;
    readonly accept: string | null;
}): Response | null {
    if (method !== 'GET' && method !== 'HEAD') return null;
    if (!prefersMarkdown({ accept })) return null;
    const match = matchMarkdownDetailPath({ path });
    if (match !== null) return seeOtherMarkdown({ location: buildMarkdownPath(match) });
    const homeLocale = matchMarkdownHomePath({ path });
    if (homeLocale === null) return null;
    return seeOtherMarkdown({ location: buildHomeMarkdownPath({ locale: homeLocale }) });
}

/** The non-storable 303 to a twin, varied on `Accept`. */
function seeOtherMarkdown({ location }: { readonly location: string }): Response {
    return new Response(null, {
        status: 303,
        headers: {
            Location: location,
            Vary: 'Accept',
            'Cache-Control': 'private, no-store'
        }
    });
}

/** A hierarchical destination URL: its locale and the path `getByPath` resolves. */
export interface DestinationHierarchyMatch {
    readonly locale: SupportedLocale;
    /** `/entre-rios/colon` for `/es/destinos/entre-rios/colon/`. */
    readonly path: string;
}

/**
 * Matches a hierarchical destination detail URL
 * (`/{lang}/destinos/{parent}/.../{slug}/`), the multi-segment form
 * `destinos/[...path].astro` resolves with `destinationsApi.getByPath`. The
 * single-segment form is {@link matchMarkdownDetailPath}'s. A path under a
 * reserved sibling route (`/destinos/atraccion/...`) or a paginated one is not
 * a destination.
 *
 * @param params.path - URL pathname.
 * @returns The match, or `null`.
 */
export function matchDestinationHierarchyPath({
    path
}: {
    readonly path: string;
}): DestinationHierarchyMatch | null {
    const match = /^\/([^/]+)\/destinos\/((?:[a-z0-9]+(?:-[a-z0-9]+)*\/){2,})$/.exec(path);
    if (!match) return null;
    const [, lang = '', rest = ''] = match;
    if (!isValidLocale(lang)) return null;
    const segments = rest.split('/').filter(Boolean);
    const { reserved } = MARKDOWN_ENTITY_ROUTES.destination;
    if (reserved.includes(segments[0] ?? '') || segments.includes('page')) return null;
    return { locale: lang, path: `/${segments.join('/')}` };
}

/** Resolves a hierarchical destination path to its public payload. */
export type DestinationPathResolver = (params: {
    readonly path: string;
}) => Promise<{ readonly ok: boolean; readonly data?: unknown }>;

/**
 * The `303` a HIERARCHICAL destination URL answers to a request that prefers
 * Markdown. Unlike the single-segment form, the URL does not carry the slug the
 * twin is addressed by, so it is resolved with the page's own lookup
 * (`getByPath`). Anything that does not resolve falls through to the HTML page,
 * which owns the 404/410/301 answers.
 *
 * @param params.method - Request method; only `GET`/`HEAD` negotiate.
 * @param params.path - URL pathname.
 * @param params.accept - `Accept` request header.
 * @param params.resolvePath - The page's path lookup.
 * @returns The redirect response, or `null`.
 */
export async function negotiateDestinationHierarchyRedirect({
    method,
    path,
    accept,
    resolvePath
}: {
    readonly method: string;
    readonly path: string;
    readonly accept: string | null;
    readonly resolvePath: DestinationPathResolver;
}): Promise<Response | null> {
    if (method !== 'GET' && method !== 'HEAD') return null;
    if (!prefersMarkdown({ accept })) return null;
    const match = matchDestinationHierarchyPath({ path });
    if (match === null) return null;
    let slug: unknown;
    try {
        const result = await resolvePath({ path: match.path });
        slug = result.ok ? (result.data as { slug?: unknown } | undefined)?.slug : undefined;
    } catch {
        return null;
    }
    if (typeof slug !== 'string' || slug === '') return null;
    return seeOtherMarkdown({
        location: buildMarkdownPath({ entityType: 'destination', locale: match.locale, slug })
    });
}

/**
 * Whether a URL negotiates its format on `Accept`, so its HTML must say so with
 * `Vary: Accept`: a public detail page, a hierarchical destination or a locale
 * home (HOS-3146). Inert at the edge today (Cloudflare ignores `Vary` outside a Cache
 * Rule's Vary setting) but correct for every other cache.
 *
 * @param params.path - URL pathname.
 * @returns `true` when the URL negotiates.
 */
export function negotiatesOnAccept({ path }: { readonly path: string }): boolean {
    return (
        matchMarkdownDetailPath({ path }) !== null ||
        matchDestinationHierarchyPath({ path }) !== null ||
        matchMarkdownHomePath({ path }) !== null
    );
}
