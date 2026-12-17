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
 * Caching: a redirect with no query string is shared-cacheable under the
 * `detail` class and tagged with the retired slug AND the target's id. The id
 * tag is what keeps it honest: any later write to the target (another rename,
 * an unpublish) purges it, so a chain never grows a second hop. The slug tag
 * purges it when another entity takes the old slug. A redirect that carries a
 * query string is private, the same rule the middleware applies to its own
 * redirects (HOS-2359): a cached redirect would replay one visitor's UTMs.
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
    const { currentSlug, entityId } = retired;

    // Absolute and canonical (the public site origin), same language; the
    // query is appended after, because the canonical builder drops it.
    const location = `${buildCanonicalUrl({
        path: buildUrl({
            locale,
            path: ENTITY_PUBLIC_PATHS[entityType](encodeURIComponent(currentSlug))
        }),
        siteUrl: getSiteUrl()
    })}${search}`;

    const [primaryTag, ...extraTags] = buildEntityCacheTags({
        entity: entityType,
        slug,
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
