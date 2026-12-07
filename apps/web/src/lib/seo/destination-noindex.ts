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
import type { DestinationCounts } from './thin-destination';
import { shouldNoindexThinDestination } from './thin-destination';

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
 * Decides the destination page's `noindex`.
 *
 * @param params - `reads`: the settled count reads, or `null` when the fetch block
 *   never completed (threw); `counts`: the counts the page ended up with.
 * @returns `true` only when every count is a measured zero.
 */
export function resolveDestinationNoindex({
    reads,
    counts
}: {
    readonly reads: DestinationCountReads | null;
    readonly counts: DestinationCounts;
}): boolean {
    const countsUnavailable =
        reads === null ||
        [reads.accResult, reads.eventsResult, reads.statsResult].some((settled) =>
            settledLoadFailed({ settled })
        );
    return shouldNoindexThinDestination({ counts, countsUnavailable });
}
