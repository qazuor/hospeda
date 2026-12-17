/**
 * @file event-succession.ts
 * @description Edition succession of recurring events (HOS-3086).
 *
 * An editor links an event to its next edition in the admin ("Continúa a la
 * edición"). The API resolves the chain server-side and puts on the public
 * payload `successor`: the LAST published edition of the chain, or nothing.
 * From that one field this module decides:
 *
 * - the detail page ({@link decideEventDetailResponse}): 301 to the successor
 *   in the same language, or render the ordinary 200 (with no successor, or
 *   one not published, the page stays a full, indexable 200; a past event
 *   only shows its "finished" badge);
 * - the sitemap: {@link isSupersededEvent} says the event is no longer the
 *   canonical page of its series and must be left out.
 *
 * Session-blind by construction: nothing here reads a cookie or the visitor.
 */

import { buildEntityCacheTags } from '@repo/cache-tags';
import { type EventSuccessorPublic, EventSuccessorPublicSchema } from '@repo/schemas';
import type { EventDetailData } from '@/data/types';
import { toEventDetailProps } from '@/lib/api/transforms';
import { applyCacheHeaders } from '@/lib/cache/response-cache';
import { getSiteUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { resolveHreflangCluster } from '@/lib/seo/hreflang-cluster';
import type { EntityTranslationSeo } from '@/lib/seo/translation-indexability';
import { buildUrl } from '@/lib/urls';

/**
 * Reads the successor off a raw public event payload, or `null` when absent
 * or malformed (a malformed one degrades to the ordinary 200, never an error).
 *
 * @param input.event - The raw event payload from the public API.
 * @returns The published successor, or `null`.
 */
export function readEventSuccessor({
    event
}: {
    readonly event: Readonly<Record<string, unknown>>;
}): EventSuccessorPublic | null {
    const parsed = EventSuccessorPublicSchema.safeParse(event.successor);
    return parsed.success ? parsed.data : null;
}

/**
 * Whether an event is superseded by a published later edition, and therefore
 * no longer canonical: its URL answers 301 and must not be in the sitemap.
 *
 * Takes the raw public payload (list item or detail) so the sitemap can call
 * it on what it already fetches.
 *
 * @param input.event - The raw event payload from the public API.
 * @returns `true` when the event has a published successor.
 */
export function isSupersededEvent({
    event
}: {
    readonly event: Readonly<Record<string, unknown>>;
}): boolean {
    return readEventSuccessor({ event }) !== null;
}

/** What the event detail page answers for an event that loaded fine. */
export type EventDetailResponse =
    | {
          /** 301 to the last published edition of the chain. */
          readonly kind: 'redirect';
          readonly successor: EventSuccessorPublic;
      }
    | {
          /** The ordinary page, with its full content. */
          readonly kind: 'render';
          readonly status: 200;
          /** The props the page renders. */
          readonly event: EventDetailData;
          /**
           * The robots decision `SEOHead` will emit for this page, computed by
           * the same {@link resolveHreflangCluster} call: `index` renders
           * `index,follow,max-image-preview:large`, `noindex` renders
           * `noindex,follow`.
           */
          readonly robots: 'index' | 'noindex';
      };

/**
 * The whole response decision of the event detail page (HOS-3086), used
 * verbatim by `eventos/[slug].astro`.
 *
 * - A published successor that is a different page: `redirect`.
 * - Anything else (no successor, an unpublished one, which the API omits, or
 *   one equal to the requested slug): `render`, status 200, with the full
 *   event props. The robots value is the HOS-3081 decision only, so a past
 *   event with no successor stays indexable, and an untranslated `/en/` or
 *   `/pt/` page stays `noindex`. Being past never changes it.
 *
 * @param input.event - The raw public event payload.
 * @param input.slug - The slug the page was requested with.
 * @param input.locale - The page's locale.
 * @param input.translation - The page's HOS-3081 decision
 *   (`resolveEntityTranslationSeo`), the same object it hands `DetailLayout`.
 * @returns See {@link EventDetailResponse}.
 */
export function decideEventDetailResponse({
    event,
    slug,
    locale,
    translation
}: {
    readonly event: Readonly<Record<string, unknown>>;
    readonly slug: string;
    readonly locale: SupportedLocale;
    readonly translation: EntityTranslationSeo;
}): EventDetailResponse {
    const successor = readEventSuccessor({ event });
    if (successor !== null && successor.slug !== slug) return { kind: 'redirect', successor };

    const cluster = resolveHreflangCluster({
        canonical: buildCanonicalUrl({
            path: buildUrl({ locale, path: ENTITY_PUBLIC_PATHS.event(encodeURIComponent(slug)) }),
            siteUrl: getSiteUrl()
        }),
        locale,
        translatedLocales: translation.translatedLocales
    });
    return {
        kind: 'render',
        status: 200,
        event: toEventDetailProps({ item: { ...event }, locale }),
        robots: cluster.noindex ? 'noindex' : 'index'
    };
}

/** Input of {@link redirectToEventSuccessor}. */
export interface RedirectToEventSuccessorInput {
    /** The raw public event payload (its `id` tags the redirect). */
    readonly event: Readonly<Record<string, unknown>>;
    /** The successor {@link decideEventDetailResponse} chose. */
    readonly successor: EventSuccessorPublic;
    /** The slug the page was requested with. */
    readonly slug: string;
    /** The page's locale; the redirect never changes language. */
    readonly locale: SupportedLocale;
    /** `Astro.locals`, where the cache tags are declared. */
    readonly locals: App.Locals;
    /**
     * `Astro.response.headers`, copied onto the redirect (built by hand
     * because `Astro.redirect` would drop the `Cache-Control` written here).
     */
    readonly headers: Headers;
    /** `Astro.url.search`, kept on the redirect so campaign parameters survive. */
    readonly search: string;
}

/**
 * The 301 of a superseded edition to its successor.
 *
 * Location: absolute and canonical (the public site origin), same language,
 * query appended after the canonical path.
 *
 * Caching: tagged with the old edition (slug + id) AND the successor (slug +
 * id), so publishing, unpublishing, renaming or deleting either one purges the
 * redirect. A redirect that carries a query string is private, the rule the
 * retired-slug redirect (HOS-3080) and the middleware (HOS-2359) follow.
 *
 * @param input - See {@link RedirectToEventSuccessorInput}.
 * @returns The 301 response.
 */
export function redirectToEventSuccessor({
    event,
    successor,
    slug,
    locale,
    locals,
    headers,
    search
}: RedirectToEventSuccessorInput): Response {
    const location = `${buildCanonicalUrl({
        path: buildUrl({
            locale,
            path: ENTITY_PUBLIC_PATHS.event(encodeURIComponent(successor.slug))
        }),
        siteUrl: getSiteUrl()
    })}${search}`;

    const eventId = typeof event.id === 'string' ? event.id : undefined;
    const [primaryTag, ...extraTags] = [
        ...buildEntityCacheTags({ entity: 'event', slug, id: eventId }),
        ...buildEntityCacheTags({ entity: 'event', slug: successor.slug, id: successor.id })
    ];
    applyCacheHeaders({
        locals,
        headers,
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
