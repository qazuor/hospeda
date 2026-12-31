/**
 * @file occupancy-range-fetch.ts
 * @description Fetches the occupancy rows of the month grid AND the continuation
 * of any stay that crosses the grid's edges (HOS-3023).
 *
 * The grid shows a fixed window (`getMonthGridRange`). A stay from 28/12 to 10/01
 * viewed in December is cut by that window at the 3rd, and a bar built from the
 * cut rows would end with a rounded cap on the 3rd, while edit and delete would
 * act on the truncated range and could shrink or partly unblock the real event.
 * So, whenever the window's edge day is occupied, the neighbouring chunk is
 * fetched too, until a chunk no longer reaches the edge.
 *
 * Framework-free: the list call is injected, so it is unit-testable.
 */

import type { AccommodationOccupancy } from '@repo/schemas';
import { type DateKey, toDateKey } from './occupancy-calendar-grid';

/** Days fetched per continuation step. */
export const CONTINUATION_CHUNK_DAYS = 62;

/** Maximum continuation steps per direction (bounds the requests of a pathological feed). */
export const MAX_CONTINUATION_STEPS = 6;

/** One `[from, to)` list call. `ok: false` aborts the whole fetch. */
export type ListOccupancyRange = (params: {
    readonly from: DateKey;
    readonly to: DateKey;
}) => Promise<
    { readonly ok: true; readonly rows: readonly AccommodationOccupancy[] } | { readonly ok: false }
>;

function shift(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * Lists the rows of `[first, last]` plus the continuation of stays that touch
 * either edge.
 *
 * @param params.first - First grid day.
 * @param params.last - Last grid day (inclusive).
 * @param params.list - Injected `[from, to)` list call (`to` exclusive).
 * @param params.isCancelled - Polled before each request; true aborts the chain.
 * @param params.isContinued - Whether a stay of the grid may go on past an edge day. By default,
 *   when anything occupies that day.
 * @returns Every row fetched, or `null` when any call failed or the fetch was cancelled.
 */
export async function fetchOccupancyWithContinuation({
    first,
    last,
    list,
    isCancelled = () => false,
    isContinued = ({ rows, edgeKey }) => rows.some((row) => row.date === edgeKey)
}: {
    readonly first: Date;
    readonly last: Date;
    readonly list: ListOccupancyRange;
    /**
     * Polled before every request. When it turns true the chain stops and the
     * result is `null`, so fast month navigation does not leave the previous
     * month's continuation requests running.
     */
    readonly isCancelled?: () => boolean;
    /**
     * With many units somebody is almost always there on the edge day, so a listing
     * with units narrows this to the stays the grid shows (HOS-4104).
     */
    readonly isContinued?: (params: {
        readonly rows: readonly AccommodationOccupancy[];
        readonly edgeKey: DateKey;
    }) => boolean;
}): Promise<readonly AccommodationOccupancy[] | null> {
    if (isCancelled()) return null;
    const base = await list({
        from: toDateKey({ date: first }),
        to: toDateKey({ date: shift(last, 1) })
    });
    if (!base.ok) return null;
    const all: AccommodationOccupancy[] = [...base.rows];

    // Forward: while the window's last day is occupied, the stay may go on.
    let edgeKey = toDateKey({ date: last });
    let cursor = last;
    for (
        let step = 0;
        step < MAX_CONTINUATION_STEPS && isContinued({ rows: all, edgeKey });
        step++
    ) {
        if (isCancelled()) return null;
        const chunkEnd = shift(cursor, CONTINUATION_CHUNK_DAYS);
        const next = await list({
            from: toDateKey({ date: shift(cursor, 1) }),
            to: toDateKey({ date: shift(chunkEnd, 1) })
        });
        if (!next.ok) return null;
        all.push(...next.rows);
        cursor = chunkEnd;
        edgeKey = toDateKey({ date: cursor });
    }

    // Backward: same, from the window's first day.
    edgeKey = toDateKey({ date: first });
    cursor = first;
    for (
        let step = 0;
        step < MAX_CONTINUATION_STEPS && isContinued({ rows: all, edgeKey });
        step++
    ) {
        if (isCancelled()) return null;
        const chunkStart = shift(cursor, -CONTINUATION_CHUNK_DAYS);
        const prev = await list({
            from: toDateKey({ date: chunkStart }),
            to: toDateKey({ date: cursor })
        });
        if (!prev.ok) return null;
        all.push(...prev.rows);
        cursor = chunkStart;
        edgeKey = toDateKey({ date: cursor });
    }
    return all;
}
