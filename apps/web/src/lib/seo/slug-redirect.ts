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
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { ENTITY_PUBLIC_PATHS, type NotifiableEntityType } from './entity-public-urls';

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

    const location = `${buildUrl({
        locale,
        path: ENTITY_PUBLIC_PATHS[entityType](encodeURIComponent(currentSlug))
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
