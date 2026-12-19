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
 * `DestinationTypeEnum.DEPARTMENT` — hierarchy level 3 (see
 * `packages/schemas/src/enums/destination-type.enum.ts`). A department holds no
 * listings of its own (its cities do), so its own counts are always zero and the
 * thin predicate must look at its child cities instead (HOS-3154).
 */
export const DESTINATION_TYPE_DEPARTMENT = 'DEPARTMENT' as const;

/** `DestinationTypeEnum.PROVINCE` — hierarchy level 2. */
export const DESTINATION_TYPE_PROVINCE = 'PROVINCE' as const;

/**
 * The destination types whose pages list their WHOLE subtree's accommodations
 * and events (HOS-3154; the province by owner decision, 19/12/2026). Every
 * surface that judges those pages (the detail page, its `/alojamientos/` and
 * `/eventos/` listings, the sitemap and `llms.txt`) reads its accommodation and
 * event counts over the subtree for these types, and over the destination
 * itself for every other type.
 */
export const SUBTREE_LISTING_DESTINATION_TYPES: ReadonlySet<string> = new Set([
    DESTINATION_TYPE_DEPARTMENT,
    DESTINATION_TYPE_PROVINCE
]);

/**
 * Whether a destination of this type lists its whole subtree.
 *
 * @param params.destinationType - The destination's hierarchy type.
 * @returns `true` for a department or a province.
 */
export function listsDestinationSubtree({
    destinationType
}: {
    readonly destinationType: string | null | undefined;
}): boolean {
    return !!destinationType && SUBTREE_LISTING_DESTINATION_TYPES.has(destinationType);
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
 * The shared thin predicate with the department exception (HOS-3154).
 *
 * A department's own counts are always zero (it holds no listings itself), so
 * the plain {@link isThinDestination} would de-index all ten departments. A
 * department is instead indexable when at least one of its child cities is
 * indexable (not thin). Every other level (country, region, province, city,
 * town, neighborhood) is judged by `counts` — this is never widened. For a
 * province those counts carry its SUBTREE's accommodations and events
 * ({@link resolveDestinationSubtreeCounts} in `destination-subtree-counts.ts`),
 * the same totals its page lists.
 *
 * The destination detail page and the dynamic sitemap both call THIS function,
 * so they cannot drift apart on the rule (the same guarantee HOS-3082 gave
 * {@link isThinDestination}).
 *
 * @param params.counts - The destination's counts: its own, except accommodations
 *   and events over its subtree for a province (ignored for a department).
 * @param params.destinationType - The destination's hierarchy type.
 * @param params.childCityCounts - Counts of the department's child cities, when
 *   the caller resolved them. Empty when the destination has none.
 * @returns `true` when the destination must be `noindex`ed and sitemap-excluded.
 */
export function isThinDestinationWithChildren({
    counts,
    destinationType,
    childCityCounts
}: {
    readonly counts: DestinationCounts;
    readonly destinationType?: string | null;
    readonly childCityCounts?: readonly DestinationCounts[];
}): boolean {
    if (destinationType === DESTINATION_TYPE_DEPARTMENT) {
        return (childCityCounts ?? []).every((city) => isThinDestination(city));
    }
    return isThinDestination(counts);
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
    countsUnavailable,
    destinationType,
    childCityCounts
}: {
    readonly counts: DestinationCounts;
    readonly countsUnavailable: boolean;
    readonly destinationType?: string | null;
    readonly childCityCounts?: readonly DestinationCounts[];
}): boolean {
    if (countsUnavailable) return false;
    return isThinDestinationWithChildren({ counts, destinationType, childCityCounts });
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

/** The hierarchy fields {@link groupDepartmentChildCities} reads from a catalog row. */
export interface DestinationHierarchyRow {
    readonly id?: string | null;
    readonly destinationType?: string | null;
    readonly path?: string | null;
}

/**
 * Groups the CITY rows of a destination catalog under each DEPARTMENT row whose
 * materialized `path` they sit under (HOS-3154). The public list exposes no
 * `parentDestinationId`, so the match is by path, with the separator included
 * in the prefix: `…/departamento-colon/` never matches `…/departamento-colonia/x`.
 *
 * It matches every CITY descendant, as the detail page's `ancestorId` read does,
 * so the sitemap and `llms.txt` (which hold the whole catalog) feed
 * {@link isThinDestinationWithChildren} the same set of cities the page reads.
 *
 * @param params.rows - The whole public destination catalog.
 * @returns The child-city rows keyed by department id (an empty array for a
 *   department with none).
 */
export function groupDepartmentChildCities<T extends DestinationHierarchyRow>({
    rows
}: {
    readonly rows: readonly T[];
}): ReadonlyMap<string, readonly T[]> {
    const byDepartment = new Map<string, readonly T[]>();
    for (const department of rows) {
        if (department.destinationType !== DESTINATION_TYPE_DEPARTMENT) continue;
        if (!department.id || !department.path) continue;
        const prefix = `${department.path.replace(/\/+$/, '')}/`;
        byDepartment.set(
            department.id,
            rows.filter(
                (row) =>
                    row.destinationType === 'CITY' &&
                    typeof row.path === 'string' &&
                    row.path.startsWith(prefix)
            )
        );
    }
    return byDepartment;
}
