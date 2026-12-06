/**
 * @file thin-destination.ts
 * @description Single source of truth for the "thin / empty destination"
 * predicate. A destination with no accommodations, events, or attractions is
 * thin content: indexing it (and listing it in the sitemap) hurts site quality,
 * so both the destination detail page and the dynamic sitemap must exclude it
 * using THIS predicate — never an ad-hoc inline check that could drift apart.
 *
 * HOS-117 T-006 (US-3).
 */

/**
 * The minimal count shape needed to decide emptiness. Each field is tolerated as
 * `undefined`/`null` (treated as 0) so the same predicate works from both the
 * destination detail page (`stats.*Count`, always numbers) and the sitemap
 * (the public destination object, where `eventsCount` is nullable).
 */
export interface DestinationCounts {
    readonly accommodationsCount?: number | null;
    readonly attractionsCount?: number | null;
    readonly eventsCount?: number | null;
}

/**
 * Decide whether a destination is thin/empty (no accommodations, events, or
 * attractions) and therefore must be `noindex`ed and excluded from the sitemap.
 *
 * @param counts - {@link DestinationCounts} from whichever source the caller has.
 * @returns `true` when every count is 0/absent, `false` if any is > 0.
 *
 * @example
 * isThinDestination({ accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 }); // true
 * isThinDestination({ accommodationsCount: 3 }); // false
 * isThinDestination({ eventsCount: null, attractionsCount: 1 }); // false
 */
export function isThinDestination(counts: DestinationCounts): boolean {
    const accommodations = counts.accommodationsCount ?? 0;
    const attractions = counts.attractionsCount ?? 0;
    const events = counts.eventsCount ?? 0;
    return accommodations === 0 && attractions === 0 && events === 0;
}

/**
 * Outage-aware wrapper of {@link isThinDestination} for the detail page (HOS-1386).
 * Takes an object and returns a primitive on purpose (RO-RO on input only).
 *
 * When a read that feeds the counts failed, the page's fallback reports `0`,
 * which is indistinguishable from a destination that really has nothing. An
 * unknown must not de-index a URL the sitemap still advertises, so it is never
 * thin. Same rule as `contentCountsUnavailable` on the author page.
 *
 * @param params - `counts`: what the page measured; `countsUnavailable`: `true`
 *   when any read feeding them failed (the zeros are fallbacks, not measurements).
 * @returns `true` only when the counts are trustworthy and all zero.
 */
export function shouldNoindexThinDestination({
    counts,
    countsUnavailable
}: {
    readonly counts: DestinationCounts;
    readonly countsUnavailable: boolean;
}): boolean {
    if (countsUnavailable) return false;
    return isThinDestination(counts);
}

/**
 * Raw shape of a public destination LIST item (from `/api/v1/public/destinations`).
 * The list endpoint does NOT expose `attractionsCount`/`eventsCount` the way the
 * detail stats endpoint does: it returns `attractions` as an **array** and only
 * includes `eventsCount` when fetched with `?includeEventCount=true`.
 */
export interface DestinationListItem {
    readonly accommodationsCount?: number | null;
    readonly attractions?: readonly unknown[] | null;
    readonly eventsCount?: number | null;
}

/**
 * Bridge a public destination LIST item to {@link DestinationCounts} so the sitemap
 * filter feeds {@link isThinDestination} the SAME three counts the detail page does
 * (which reads them from the stats endpoint). Without this, `attractionsCount` and
 * `eventsCount` would be `undefined` on every list item and the sitemap would drop
 * any destination with 0 accommodations even when it has events or attractions —
 * diverging from the page's `noindex` decision (HOS-117 T-006 / US-3).
 *
 * @param item - A public destination list item (fetched with `includeEventCount=true`).
 * @returns The three counts, ready for {@link isThinDestination}.
 */
export function destinationListItemCounts(item: DestinationListItem): DestinationCounts {
    return {
        accommodationsCount: item.accommodationsCount ?? undefined,
        attractionsCount: Array.isArray(item.attractions) ? item.attractions.length : undefined,
        eventsCount: item.eventsCount ?? undefined
    };
}
