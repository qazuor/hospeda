/**
 * @file slug-redirect.ts
 * @description The 301 a public detail page answers for a RETIRED slug
 * (HOS-3080).
 *
 * When an entity is renamed, its old slug is recorded on the API side. A
 * detail page whose fetch comes back 404 asks the resolver whether the slug
 * it was given is one of those; if so, it answers a permanent redirect to the
 * entity's current canonical URL in the SAME language, instead of a 404 that
 * throws away the old URL's links and search ranking.
 *
 * Session-blind by construction: nothing here reads a cookie or the visitor,
 * so the redirect is the same for everybody and may be shared-cached.
 */

import { buildEntityCacheTags } from '@repo/cache-tags';
import { SlugRedirectResolveResponseSchema } from '@repo/schemas';
import { slugRedirectsApi } from '@/lib/api/endpoints-slug-redirects';
import { applyCacheHeaders } from '@/lib/cache/response-cache';
import { getSiteUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { buildCanonicalUrl } from './canonical-url';
import { ENTITY_PUBLIC_PATHS, type NotifiableEntityType } from './entity-public-urls';

/** A retired slug's successor, as the resolver reports it. */
export interface RetiredSlugTarget {
    /** The entity's current slug. */
    readonly currentSlug: string;
    /** The entity's id (tags the redirect so a write to the target purges it). */
    readonly entityId: string;
}

/**
 * Asks the API whether `slug` is a retired slug of an entity and, if so, what
 * the entity's current slug is (HOS-3080).
 *
 * Shared by the HTML detail pages ({@link resolveRetiredSlugRedirect}) and the
 * Markdown twins (HOS-962), which answer the same 301 to a different URL.
 *
 * @param params.entityType - Which entity the slug was asked for.
 * @param params.slug - The slug that was not found.
 * @returns The target, or `null` when there is none or the lookup failed.
 */
export async function lookupRetiredSlug({
    entityType,
    slug
}: {
    readonly entityType: NotifiableEntityType;
    readonly slug: string;
}): Promise<RetiredSlugTarget | null> {
    let result: Awaited<ReturnType<typeof slugRedirectsApi.resolve>>;
    try {
        result = await slugRedirectsApi.resolve({ entityType, slug });
    } catch {
        return null;
    }
    if (!result.ok) return null;

    const parsed = SlugRedirectResolveResponseSchema.safeParse(result.data);
    if (!parsed.success) return null;
    const { currentSlug, entityId } = parsed.data;
    if (currentSlug === slug) return null;
    return { currentSlug, entityId };
}

/** Input of {@link resolveRetiredSlugRedirect}. */
export interface ResolveRetiredSlugRedirectInput {
    /** Which detail page could not find the slug. */
    readonly entityType: NotifiableEntityType;
    /** The slug the page was asked for. */
    readonly slug: string;
    /** The page's locale; the redirect never changes language. */
    readonly locale: SupportedLocale;
    /** `Astro.locals`, where the cache tags are declared. */
    readonly locals: App.Locals;
    /**
     * `Astro.response.headers`. Copied onto the redirect, which is built by
     * hand because `Astro.redirect` would drop the `Cache-Control` written here.
     */
    readonly headers: Headers;
    /** `Astro.url.search`, kept on the redirect so campaign parameters survive. */
    readonly search: string;
}

/**
 * Builds the 301 for a retired slug, or returns `null` when there is none and
 * the page should answer its usual 404.
 *
 * Any failure to resolve (the API down, an unexpected payload) also returns
 * `null`: a missing redirect degrades to the 404 the page answered before
 * HOS-3080, never to an error page.
 *
 * @param input - See {@link ResolveRetiredSlugRedirectInput}.
 * @returns The redirect response, or `null`.
 */
export async function resolveRetiredSlugRedirect({
    entityType,
    slug,
    locale,
    locals,
    headers,
    search
}: ResolveRetiredSlugRedirectInput): Promise<Response | null> {
    const retired = await lookupRetiredSlug({ entityType, slug });
    if (retired === null) return null;
    return buildSlugRedirectResponse({
        entityType,
        currentSlug: retired.currentSlug,
        entityId: retired.entityId,
        tagSlug: slug,
        locale,
        locals,
        headers,
        search
    });
}

/** Input of the shared flat-URL 301 builder. */
interface BuildSlugRedirectInput {
    readonly entityType: NotifiableEntityType;
    /** The entity's current slug — the flat URL the redirect points to. */
    readonly currentSlug: string;
    readonly entityId: string;
    /**
     * The slug to tag the redirect with. A retired slug redirect tags the RETIRED
     * slug (so a new owner of that slug purges it); a hierarchical-path redirect
     * tags the target slug, since the old path is not a slug at all.
     */
    readonly tagSlug: string;
    /**
     * Path segments appended after the flat URL (HOS-3161: a destination listing
     * subroute such as `['alojamientos', 'page', '2']`). Empty for the detail.
     */
    readonly subroute?: readonly string[];
    readonly locale: SupportedLocale;
    readonly locals: App.Locals;
    readonly headers: Headers;
    readonly search: string;
}

/**
 * The 301 to an entity's flat canonical URL, shared by the retired-slug resolver
 * (HOS-3080) and the hierarchical-path→flat resolver (HOS-3154).
 *
 * Caching: a redirect with no query string is shared-cacheable under the
 * `detail` class and tagged with the slug AND the target's id. The id tag is
 * what keeps it honest: any later write to the target (another rename, an
 * unpublish) purges it, so a chain never grows a second hop. The slug tag
 * purges it when another entity takes the slug. A redirect that carries a
 * query string is private, the same rule the middleware applies to its own
 * redirects (HOS-2359): a cached redirect would replay one visitor's UTMs.
 */
function buildSlugRedirectResponse({
    entityType,
    currentSlug,
    entityId,
    tagSlug,
    subroute = [],
    locale,
    locals,
    headers,
    search
}: BuildSlugRedirectInput): Response {
    // Absolute and canonical (the public site origin), same language; the
    // query is appended after, because the canonical builder drops it.
    const entityPath = ENTITY_PUBLIC_PATHS[entityType](encodeURIComponent(currentSlug));
    const subroutePath = subroute.map((segment) => encodeURIComponent(segment)).join('/');
    const location = `${buildCanonicalUrl({
        path: buildUrl({
            locale,
            path: subroutePath === '' ? entityPath : `${entityPath}${subroutePath}/`
        }),
        siteUrl: getSiteUrl()
    })}${search}`;

    const [primaryTag, ...extraTags] = buildEntityCacheTags({
        entity: entityType,
        slug: tagSlug,
        id: entityId
    });
    applyCacheHeaders({
        locals,
        headers,
        // Unpurgeable (no tag) or visitor-specific (a query) stays private.
        cacheable: search === '' && primaryTag !== undefined,
        cacheClass: 'detail',
        // The fallback only satisfies the non-empty tuple type: with no
        // primary tag `cacheable` is false and the tags are never read.
        tags: primaryTag === undefined ? ['unused'] : [primaryTag, ...extraTags]
    });

    const redirectHeaders = new Headers(headers);
    redirectHeaders.set('Location', location);
    return new Response(null, { status: 301, headers: redirectHeaders });
}

/** Input of {@link buildDestinationFlatRedirect}. */
export interface BuildDestinationFlatRedirectInput {
    /** The destination's current slug (the last segment of the old path). */
    readonly slug: string;
    /** The destination's id (tags the redirect so a rename/unpublish purges it). */
    readonly entityId: string;
    /**
     * The listing subroute the request carried after the destination path
     * (HOS-3161), kept on the flat target. Empty or absent for the detail page.
     */
    readonly subroute?: readonly string[];
    readonly locale: SupportedLocale;
    readonly locals: App.Locals;
    readonly headers: Headers;
    readonly search: string;
}

/**
 * The 301 a destination page answers for a hierarchical path whose destination
 * still exists: an old path whose last segment still resolves as a published
 * destination (HOS-3154), or a path that resolves as it is (HOS-3161).
 *
 * A reparented city's old URL `/es/destinos/…/departamento-uruguay/colon/` no
 * longer matches a live path, but `colon` is still the city's slug — so the
 * page redirects it to its flat `/es/destinos/colon/` URL, preserving the
 * locale and any query string. Reuses the retired-slug 301 builder (HOS-3080)
 * rather than a parallel one.
 *
 * @param input - See {@link BuildDestinationFlatRedirectInput}.
 * @returns The 301 response.
 */
export function buildDestinationFlatRedirect({
    slug,
    entityId,
    subroute = [],
    locale,
    locals,
    headers,
    search
}: BuildDestinationFlatRedirectInput): Response {
    return buildSlugRedirectResponse({
        entityType: 'destination',
        currentSlug: slug,
        entityId,
        tagSlug: slug,
        subroute,
        locale,
        locals,
        headers,
        search
    });
}

/**
 * The shape a slug must have before it is sent to the API or written into a
 * redirect: lowercase ASCII words joined by single hyphens. A path segment that
 * does not match (encoded slashes, dots, query characters) is never a
 * destination slug, so it answers 404 without a lookup.
 */
export const DESTINATION_SLUG_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The minimal result of the destination slug read this resolver needs. */
interface DestinationBySlugRead {
    readonly ok: boolean;
    readonly data?: { readonly id?: unknown; readonly slug?: unknown } | null;
}

/** Input of {@link resolveHierarchicalDestinationRedirect}. */
export interface ResolveHierarchicalDestinationRedirectInput {
    /** HTTP status of the failed hierarchical (`getByPath`) fetch. */
    readonly status: number;
    /**
     * The destination part of the request path, after `/destinos/` and without
     * a listing subroute (see `splitDestinationSubroute`).
     */
    readonly segments: readonly string[];
    /** The listing subroute split off the request (HOS-3161); kept on the target. */
    readonly subroute?: readonly string[];
    /** The public destination-by-slug read. */
    readonly fetchBySlug: (params: { readonly slug: string }) => Promise<DestinationBySlugRead>;
    readonly locale: SupportedLocale;
    readonly locals: App.Locals;
    readonly headers: Headers;
    readonly search: string;
}

/**
 * Decides whether a failed multi-segment destination path is an OLD
 * hierarchical URL of a destination that still exists (HOS-3154).
 *
 * Only a real 404 of a multi-segment path qualifies: a 410 or a 5xx keeps its
 * own answer, and a single segment is the retired-slug resolver's job. The
 * last segment must have a slug's shape, and the 301 points to the slug the
 * API RETURNED (never the raw path segment), so the Location is always a URL
 * this site built. Any other outcome (no such destination, a failed or
 * throwing read, a payload without id/slug) is `null`: the page keeps its 404.
 *
 * @param input - See {@link ResolveHierarchicalDestinationRedirectInput}.
 * @returns The 301, or `null`.
 */
export async function resolveHierarchicalDestinationRedirect({
    status,
    segments,
    subroute = [],
    fetchBySlug,
    locale,
    locals,
    headers,
    search
}: ResolveHierarchicalDestinationRedirectInput): Promise<Response | null> {
    if (status !== 404 || segments.length < 2) return null;
    const lastSegment = segments[segments.length - 1] ?? '';
    if (!DESTINATION_SLUG_SHAPE.test(lastSegment)) return null;
    let read: DestinationBySlugRead;
    try {
        read = await fetchBySlug({ slug: lastSegment });
    } catch {
        return null;
    }
    const id = read.ok ? read.data?.id : undefined;
    const slug = read.ok ? read.data?.slug : undefined;
    if (typeof id !== 'string' || id.length === 0) return null;
    if (typeof slug !== 'string' || !DESTINATION_SLUG_SHAPE.test(slug)) return null;
    return buildDestinationFlatRedirect({
        slug,
        entityId: id,
        subroute,
        locale,
        locals,
        headers,
        search
    });
}

/** Input of {@link respondToMissingDetail}. */
export interface RespondToMissingDetailInput extends Omit<ResolveRetiredSlugRedirectInput, 'slug'> {
    /** HTTP status of the detail fetch that failed. */
    readonly status: number;
    /**
     * The slug to look up as a retired one, or `undefined` when the request
     * cannot be a retired slug (a multi-segment destination path).
     */
    readonly slug: string | undefined;
}

/**
 * The whole answer of a public detail page whose fetch failed (HOS-3080).
 *
 * The six detail pages call this one function in their `!result.ok` branch,
 * so the decision lives here, once, and is tested here:
 * - `410` stays `410` (soft-deleted, deindex fast — HOS-117 T-022);
 * - `404` asks the resolver and answers its `301` when the slug was retired;
 * - anything else, or a `404` with no redirect, answers `404`.
 *
 * @param input - See {@link RespondToMissingDetailInput}.
 * @returns The response the page must return.
 */
export async function respondToMissingDetail({
    status,
    slug,
    ...rest
}: RespondToMissingDetailInput): Promise<Response> {
    if (status === 410) return new Response(null, { status: 410 });
    if (status === 404 && slug !== undefined && slug.length > 0) {
        const redirect = await resolveRetiredSlugRedirect({ ...rest, slug });
        if (redirect) return redirect;
    }
    return new Response(null, { status: 404 });
}
