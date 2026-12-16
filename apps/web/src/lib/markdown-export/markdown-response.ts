/**
 * @file markdown-export/markdown-response.ts
 * @description The whole answer of a `/{lang}/{segment}/{slug}.md` request
 * (HOS-962). The six `[slug].md.ts` endpoints are one call to
 * {@link serveEntityMarkdown}.
 *
 * Status contract, mirroring the HTML detail page (HOS-117, HOS-3080):
 * - `200` with the document;
 * - `410` when the entity was soft-deleted;
 * - `301` to the CURRENT slug's `.md` when the slug was retired;
 * - `404` otherwise (including an unsupported language);
 * - `503` (never cached) when the API call itself throws.
 *
 * Indexability (HOS-3081): an `/en/` or `/pt/` document whose entity is not
 * really translated is still served (agents may want it) but carries
 * `X-Robots-Tag: noindex` and `Link: <…/es/…md>; rel="canonical"`, exactly the
 * decision the HTML page publishes through `<meta robots>` and its canonical.
 *
 * Caching: these responses run the full middleware (only its trailing-slash
 * redirect is skipped, see `isMarkdownTwinPath`), but an endpoint never feeds
 * the page cache-tag collector, so they build their own headers with
 * `buildStaticCacheHeaders` — the `detail` class budget and the SAME entity
 * tags as the HTML page, so one purge evicts both. Collection tags are never
 * used: a detail document is not a listing.
 */

import { buildEntityCacheTags } from '@repo/cache-tags';
import { resolveCacheableControl } from '@/lib/cache/cache-classes';
import { buildStaticCacheHeaders } from '@/lib/cache/response-cache';
import { getNoindexHosts, getSiteUrl } from '@/lib/env';
import { createTranslations, isValidLocale, type SupportedLocale } from '@/lib/i18n';
import { parseNoindexHosts } from '@/lib/noindex-hosts';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { lookupRetiredSlug } from '@/lib/seo/slug-redirect';
import { isTranslated } from '@/lib/seo/translation-indexability';
import { buildUrl } from '@/lib/urls';
import {
    buildDestinationMarkdown,
    buildEventMarkdown,
    buildPostMarkdown,
    type ContentMarkdownInput
} from './content-markdown';
import {
    buildAccommodationMarkdown,
    buildExperienceMarkdown,
    buildVenueMarkdown,
    type ListingMarkdownInput
} from './listing-markdown';
import { buildMarkdownUrl, MARKDOWN_CONTENT_TYPE } from './markdown-routes';
import type { MarkdownSupplement, MarkdownSupplementLoader } from './markdown-supplements';
import { type MarkdownEntityType, pickPublicFields } from './public-fields';
import { type MarkdownRenderContext, resolveDocumentFaqs } from './render-context';

/** Result of a public detail fetch (the subset of `ApiResult` read here). */
export type MarkdownDetailFetchResult =
    | {
          readonly ok: true;
          readonly data: unknown;
          /**
           * The API answered 2xx with `no-store`: its degraded state (HOS-2009,
           * e.g. the owner's effective set failed to resolve). Never cached.
           */
          readonly degraded?: true;
      }
    | { readonly ok: false; readonly error: { readonly status: number } };

/** Fetches the public detail payload of one entity by slug. */
export type MarkdownDetailFetcher = (params: {
    readonly slug: string;
}) => Promise<MarkdownDetailFetchResult>;

/** Renderer per entity. */
const RENDERERS: Readonly<
    Record<MarkdownEntityType, (input: ListingMarkdownInput & ContentMarkdownInput) => string>
> = {
    accommodation: buildAccommodationMarkdown,
    venue: buildVenueMarkdown,
    experience: buildExperienceMarkdown,
    destination: buildDestinationMarkdown,
    event: buildEventMarkdown,
    post: buildPostMarkdown
};

/** Hosts that must never be indexed (staging), read once like `llms.txt` does. */
const NOINDEX_HOSTS = parseNoindexHosts(getNoindexHosts());

/** Headers of an uncacheable error answer. */
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

/** Input of {@link serveEntityMarkdown}. */
export interface ServeEntityMarkdownInput {
    /** Which entity the endpoint serves. */
    readonly entityType: MarkdownEntityType;
    /** `params.lang` of the route. */
    readonly lang: string | undefined;
    /** `params.slug` of the route (already decoded by Astro). */
    readonly slug: string | undefined;
    /** The incoming request (host, for the staging noindex). */
    readonly request: Request;
    /** Fetches the public detail payload. */
    readonly fetchDetail: MarkdownDetailFetcher;
    /** The extra reads the entity's HTML page makes (FAQs, destination counts). */
    readonly loadSupplement?: MarkdownSupplementLoader;
}

/**
 * The `X-Robots-Tag` value, or `null` when the document is indexable: a
 * staging host never indexes; an untranslated locale (HOS-3081) or a page the
 * HTML marks `noindex` for its content (a thin destination) does not either.
 */
function resolveRobotsTag({
    request,
    translated,
    contentNoindex
}: {
    readonly request: Request;
    readonly translated: boolean;
    readonly contentNoindex: boolean;
}): string | null {
    const host = (request.headers.get('host') ?? new URL(request.url).host).toLowerCase();
    if (NOINDEX_HOSTS.includes(host)) return 'noindex, nofollow';
    return translated && !contentNoindex ? null : 'noindex, follow';
}

/** Runs the supplement loader; a loader that throws degrades, never fails, the twin. */
async function loadSupplementSafely({
    loadSupplement,
    payload
}: {
    readonly loadSupplement: MarkdownSupplementLoader | undefined;
    readonly payload: Readonly<Record<string, unknown>>;
}): Promise<MarkdownSupplement> {
    if (loadSupplement === undefined) return {};
    try {
        return await loadSupplement({ payload });
    } catch {
        return { degraded: true };
    }
}

/** Cache headers of a response purged by the entity's tags. */
function entityCacheHeaders({
    entityType,
    slug,
    id
}: {
    readonly entityType: MarkdownEntityType;
    readonly slug: string;
    readonly id: string | undefined;
}): Readonly<Record<string, string>> {
    const [primary, ...rest] = buildEntityCacheTags({ entity: entityType, slug, id });
    if (primary === undefined) return NO_STORE_HEADERS;
    return buildStaticCacheHeaders({
        cacheControl: resolveCacheableControl({ cacheClass: 'detail' }),
        tags: [primary, ...rest]
    });
}

/** The 301/404 answer of a slug the API does not know (HOS-3080). */
async function respondToMissingSlug({
    entityType,
    locale,
    slug
}: {
    readonly entityType: MarkdownEntityType;
    readonly locale: SupportedLocale;
    readonly slug: string;
}): Promise<Response> {
    const retired = await lookupRetiredSlug({ entityType, slug });
    if (retired === null) return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
    return new Response(null, {
        status: 301,
        headers: {
            Location: buildMarkdownUrl({
                siteUrl: getSiteUrl(),
                entityType,
                locale,
                slug: retired.currentSlug
            }),
            // Tagged with the retired slug AND the target id, like the HTML
            // redirect: a later write to the target, or another entity taking
            // the old slug, purges it.
            ...entityCacheHeaders({ entityType, slug, id: retired.entityId })
        }
    });
}

/**
 * Serves the Markdown twin of a public detail page.
 *
 * @param input - See {@link ServeEntityMarkdownInput}.
 * @returns The response the endpoint must return.
 */
export async function serveEntityMarkdown({
    entityType,
    lang,
    slug,
    request,
    fetchDetail,
    loadSupplement
}: ServeEntityMarkdownInput): Promise<Response> {
    if (!lang || !isValidLocale(lang) || !slug) {
        return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
    }
    const locale = lang;

    let result: MarkdownDetailFetchResult;
    try {
        result = await fetchDetail({ slug });
    } catch {
        return new Response(null, { status: 503, headers: NO_STORE_HEADERS });
    }
    if (!result.ok) {
        if (result.error.status === 410) {
            return new Response(null, { status: 410, headers: NO_STORE_HEADERS });
        }
        if (result.error.status === 404) return respondToMissingSlug({ entityType, locale, slug });
        // Same as the HTML page (`respondToMissingDetail`): any other failure is a 404.
        return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
    }
    const raw = result.data;
    if (raw === null || typeof raw !== 'object') {
        return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
    }
    const rawPayload = raw as Readonly<Record<string, unknown>>;
    const supplement = await loadSupplementSafely({ loadSupplement, payload: rawPayload });
    const projected = pickPublicFields({ entityType, payload: rawPayload });
    const fetchedFaqs =
        supplement.fetchedFaqs === undefined
            ? undefined
            : pickPublicFields({ entityType, payload: { faqs: supplement.fetchedFaqs } }).faqs;

    const siteUrl = getSiteUrl();
    // The translation decision reads the FULL payload, exactly as the HTML page
    // does: it is a decision, not output, and must not drift from the page.
    const translated = isTranslated({ entity: rawPayload, locale, kind: entityType });
    const selfUrl = buildMarkdownUrl({ siteUrl, entityType, locale, slug });
    const spanishUrl = buildMarkdownUrl({ siteUrl, entityType, locale: 'es', slug });
    const context: MarkdownRenderContext = {
        locale,
        ...createTranslations(locale),
        siteOrigin: siteUrl.replace(/\/+$/, ''),
        htmlUrl: buildCanonicalUrl({
            path: buildUrl({
                locale,
                path: ENTITY_PUBLIC_PATHS[entityType](encodeURIComponent(slug))
            }),
            siteUrl
        }),
        canonicalMarkdownUrl: translated ? null : spanishUrl,
        faqs: resolveDocumentFaqs({ inline: projected.faqs, fetched: fetchedFaqs, locale })
    };
    const body = RENDERERS[entityType]({ payload: projected, context });

    const robots = resolveRobotsTag({
        request,
        translated,
        contentNoindex: supplement.contentNoindex === true
    });
    const id = typeof rawPayload.id === 'string' ? rawPayload.id : undefined;
    // HOS-2009 / HOS-1154: a degraded read (the API's `no-store` 2xx, or a read
    // the page itself treats as degrading) is never cached, exactly as the HTML
    // page vetoes its own cache: no shared Cache-Control and no tags.
    const degraded = result.degraded === true || supplement.degraded === true;
    return new Response(body, {
        status: 200,
        headers: {
            'Content-Type': MARKDOWN_CONTENT_TYPE,
            'X-Content-Type-Options': 'nosniff',
            Link: `<${translated ? selfUrl : spanishUrl}>; rel="canonical"`,
            ...(degraded ? NO_STORE_HEADERS : entityCacheHeaders({ entityType, slug, id })),
            ...(robots !== null && { 'X-Robots-Tag': robots })
        }
    });
}
