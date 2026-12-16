/**
 * @file event-succession.ts
 * @description Edition succession of recurring events (HOS-3086).
 *
 * An editor links an event to its next edition in the admin ("Continúa a la
 * edición"). The API resolves the chain server-side and puts on the public
 * payload `successor`: the LAST published edition of the chain, or nothing.
 * From that one field this module decides:
 *
 * - the detail page: 301 to the successor in the same language, or render the
 *   ordinary 200 (with no successor, or one not published, the page stays a
 *   full, indexable 200; a past event only shows its "finished" badge);
 * - the sitemap: {@link isSupersededEvent} says the event is no longer the
 *   canonical page of its series and must be left out.
 *
 * Session-blind by construction: nothing here reads a cookie or the visitor.
 */

import { buildEntityCacheTags } from '@repo/cache-tags';
import { type EventSuccessorPublic, EventSuccessorPublicSchema } from '@repo/schemas';
import { applyCacheHeaders } from '@/lib/cache/response-cache';
import { getSiteUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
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

/** What the detail page must do with an event that loaded fine. */
export type EventSuccessionDecision =
    | { readonly kind: 'render' }
    | { readonly kind: 'redirect'; readonly successor: EventSuccessorPublic };

/**
 * The pure decision of the event detail page (HOS-3086).
 *
 * Redirects only when there is a published successor that is a different
 * page. A successor whose slug equals the requested one would redirect to
 * itself, so it renders instead.
 *
 * @param input.slug - The slug the page was requested with.
 * @param input.successor - The resolved successor, or `null`.
 * @returns `redirect` with the target, or `render`.
 */
export function decideEventSuccession({
    slug,
    successor
}: {
    readonly slug: string;
    readonly successor: EventSuccessorPublic | null;
}): EventSuccessionDecision {
    if (successor === null || successor.slug === slug) return { kind: 'render' };
    return { kind: 'redirect', successor };
}

/** Input of {@link respondToEventSuccession}. */
export interface RespondToEventSuccessionInput {
    /** The raw public event payload. */
    readonly event: Readonly<Record<string, unknown>>;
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
 * The 301 of a superseded edition, or `null` when the page must render its
 * ordinary 200.
 *
 * Location: absolute and canonical (the public site origin), same language,
 * query appended after the canonical path.
 *
 * Caching: tagged with the old edition (slug + id) AND the successor (slug +
 * id), so publishing, unpublishing, renaming or deleting either one purges the
 * redirect. A redirect that carries a query string is private, the rule the
 * retired-slug redirect (HOS-3080) and the middleware (HOS-2359) follow.
 *
 * @param input - See {@link RespondToEventSuccessionInput}.
 * @returns The redirect response, or `null`.
 */
export function respondToEventSuccession({
    event,
    slug,
    locale,
    locals,
    headers,
    search
}: RespondToEventSuccessionInput): Response | null {
    const decision = decideEventSuccession({ slug, successor: readEventSuccessor({ event }) });
    if (decision.kind === 'render') return null;
    const { successor } = decision;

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
