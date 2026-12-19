/**
 * @file destination-noindex.ts
 * @description The destination detail page's "is this load a failure?" and
 * "should it be noindex?" decisions, kept out of the page so they can be tested
 * (HOS-1386). Only the reads that feed the counts count here: the province
 * cities fetch degrades the cache but never changes the robots directive.
 *
 * Convention: helpers here take an object and may return a primitive (RO-RO on
 * the input side only), matching `shouldNoindexThinDestination`.
 */
import {
    DESTINATION_TYPE_DEPARTMENT,
    type DestinationCounts,
    type DestinationListItem,
    destinationListItemCounts,
    shouldNoindexThinDestination
} from './thin-destination';

/** The settled reads whose results feed the destination counts. */
export interface DestinationCountReads {
    readonly accResult: PromiseSettledResult<unknown>;
    readonly eventsResult: PromiseSettledResult<unknown>;
    readonly statsResult: PromiseSettledResult<unknown>;
}

/**
 * Whether a settled list result represents a FAILED load, as opposed to a
 * successful one that happened to be empty.
 *
 * @param params - `settled`: a settled entry from `Promise.allSettled`.
 * @returns `true` when the read rejected or answered `ok: false`.
 */
export function settledLoadFailed({
    settled
}: {
    readonly settled: PromiseSettledResult<unknown>;
}): boolean {
    if (settled.status === 'rejected') return true;
    return (settled.value as { ok?: boolean } | undefined)?.ok !== true;
}

/**
 * The counts of a department's child cities, from the settled public list read
 * `destinationsApi.list({ ancestorId, destinationType: 'CITY', includeEventCount })`
 * (HOS-3154). That is the same endpoint, enrichment and count bridge
 * ({@link destinationListItemCounts}) the sitemap and `llms.txt` read, so the
 * page cannot judge a city by different counts than they do.
 *
 * @param params - `settled`: the settled list read.
 * @returns The counts, `[]` for a measured department with no cities, or `null`
 *   when they are unknown: the read failed or rejected, has no item list, or is
 *   partial (more cities than one page carried).
 */
export function readDepartmentCityCounts({
    settled
}: {
    readonly settled: PromiseSettledResult<unknown>;
}): readonly DestinationCounts[] | null {
    if (settledLoadFailed({ settled })) return null;
    const data = (settled as PromiseFulfilledResult<{ data?: unknown }>).value.data as
        | { items?: unknown; pagination?: { total?: unknown } }
        | null
        | undefined;
    if (!Array.isArray(data?.items)) return null;
    const items = data.items as readonly DestinationListItem[];
    const total = data.pagination?.total;
    if (typeof total === 'number' && total > items.length) return null;
    return items.map((item) => destinationListItemCounts(item));
}

/**
 * Decides the destination page's `noindex`.
 *
 * A department's indexability depends on its child cities, not its own (always
 * zero) counts (HOS-3154): when the child-city counts are unknown (`null` or
 * absent), the page stays indexable (fail open, the same rule as
 * `countsUnavailable`), never de-indexed on an unknown.
 *
 * @param params - `reads`: the settled count reads, or `null` when the fetch block
 *   never completed (threw); `counts`: the counts the page ended up with;
 *   `destinationType`/`childCityCounts`: the department inputs (ignored for every
 *   other type), `childCityCounts` from {@link readDepartmentCityCounts}.
 * @returns `true` only when every count is a measured zero (or, for a department,
 *   every child city is a measured thin one).
 */
export function resolveDestinationNoindex({
    reads,
    counts,
    destinationType,
    childCityCounts
}: {
    readonly reads: DestinationCountReads | null;
    readonly counts: DestinationCounts;
    readonly destinationType?: string | null;
    readonly childCityCounts?: readonly DestinationCounts[] | null;
}): boolean {
    const countReadsFailed =
        reads === null ||
        [reads.accResult, reads.eventsResult, reads.statsResult].some((settled) =>
            settledLoadFailed({ settled })
        );
    const departmentCitiesUnknown =
        destinationType === DESTINATION_TYPE_DEPARTMENT && childCityCounts == null;
    return shouldNoindexThinDestination({
        counts,
        countsUnavailable: countReadsFailed || departmentCitiesUnknown,
        destinationType,
        childCityCounts: childCityCounts ?? undefined
    });
}
