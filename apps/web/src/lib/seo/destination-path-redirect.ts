/**
 * @file destination-path-redirect.ts
 * @description HOS-3161 — a destination is served at ONE URL, the flat
 * `/{lang}/destinos/{slug}/`. The catch-all destination route also resolves the
 * full hierarchical path (`/es/destinos/argentina/litoral/entre-rios/`), which
 * used to render a second, self-canonical, indexable copy of the page. Any
 * destination URL of more than one segment now answers 301 to the flat one.
 *
 * The flat route's listing subroutes (`/destinos/<slug>/alojamientos/`,
 * `/eventos/`, ...) are served by their own `[slug]/<sub>/` pages, which Astro
 * prefers over the catch-all, so they never reach this decision. A hierarchical
 * path followed by one of those subroutes does reach the catch-all; it is split
 * here and answers 301 to the flat URL + the same subroute.
 *
 * Session-blind by construction: nothing here reads a cookie or the visitor.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { DISCOVERY_VERTICALS } from '@/lib/listing/discovery-verticals';
import { buildDestinationFlatRedirect, DESTINATION_SLUG_SHAPE } from './slug-redirect';

/**
 * The listing subroutes the flat destination route serves under
 * `pages/[lang]/destinos/[slug]/` (a test keeps this in step with the folders).
 */
export const DESTINATION_SUBROUTES: readonly string[] = [
    'alojamientos',
    'eventos',
    ...Object.values(DISCOVERY_VERTICALS).map((vertical) => vertical.segment)
];

/** A positive page number, as the subroute pagination shims accept it. */
const PAGE_NUMBER = /^[1-9][0-9]*$/;

/** Result of {@link splitDestinationSubroute}. */
export interface SplitDestinationSubrouteResult {
    /** The destination part of the path (what is looked up). */
    readonly segments: readonly string[];
    /** The listing subroute that followed it, or empty. */
    readonly subroute: readonly string[];
}

/**
 * Splits a trailing listing subroute (`<sub>` or `<sub>/page/<n>`) off a
 * HIERARCHICAL destination path.
 *
 * Only a destination part of two or more segments is split: a one-segment
 * prefix is the flat `[slug]/<sub>/` route, which Astro serves on its own, so a
 * flat URL with a subroute is never taken for a hierarchical one.
 *
 * @param params.segments - The request path's segments after `/destinos/`.
 * @returns The destination segments and the subroute (empty when none).
 */
export function splitDestinationSubroute({
    segments
}: {
    readonly segments: readonly string[];
}): SplitDestinationSubrouteResult {
    const count = segments.length;
    const isSub = (segment: string | undefined) =>
        segment !== undefined && DESTINATION_SUBROUTES.includes(segment);

    const paginated =
        count >= 5 &&
        isSub(segments[count - 3]) &&
        segments[count - 2] === 'page' &&
        PAGE_NUMBER.test(segments[count - 1] ?? '');
    if (paginated) {
        return { segments: segments.slice(0, -3), subroute: segments.slice(-3) };
    }
    if (count >= 3 && isSub(segments[count - 1])) {
        return { segments: segments.slice(0, -1), subroute: segments.slice(-1) };
    }
    return { segments, subroute: [] };
}

/** Input of {@link redirectResolvedDestinationPath}. */
export interface RedirectResolvedDestinationPathInput {
    /** The destination segments that were looked up (subroute already split off). */
    readonly segments: readonly string[];
    /** The listing subroute split off the request, kept on the target. */
    readonly subroute: readonly string[];
    /** The destination the lookup returned. */
    readonly destination: { readonly id?: unknown; readonly slug?: unknown };
    readonly locale: SupportedLocale;
    /** `Astro.locals`, where the redirect's cache tags are declared. */
    readonly locals: App.Locals;
    /** `Astro.response.headers`, copied onto the redirect. */
    readonly headers: Headers;
    /** `Astro.url.search`, kept on the redirect. */
    readonly search: string;
}

/**
 * Decides the answer for a destination path that RESOLVED (HOS-3161).
 *
 * - The flat URL (one segment, no subroute) renders: `null`.
 * - Anything longer answers 301 to `/{lang}/destinos/{slug}/` (+ subroute),
 *   using the slug the API RETURNED, never a raw path segment, with the same
 *   cache rules as every other flat redirect (shared and tagged by the
 *   destination without a query, private with one).
 * - A payload without a usable id or slug answers 404: the hierarchical URL is
 *   never rendered, so it can never be indexed or self-canonical.
 *
 * @param input - See {@link RedirectResolvedDestinationPathInput}.
 * @returns The response the page must return, or `null` to render it.
 */
export function redirectResolvedDestinationPath({
    segments,
    subroute,
    destination,
    locale,
    locals,
    headers,
    search
}: RedirectResolvedDestinationPathInput): Response | null {
    if (segments.length <= 1 && subroute.length === 0) return null;
    const { id, slug } = destination;
    if (typeof id !== 'string' || id.length === 0) return new Response(null, { status: 404 });
    if (typeof slug !== 'string' || !DESTINATION_SLUG_SHAPE.test(slug)) {
        return new Response(null, { status: 404 });
    }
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
