/**
 * @file occupancy-bar-layout.ts
 * @description Pure helpers that turn flat per-day occupancy rows into
 * multi-day EVENT SPANS and lay those spans out as horizontal bars over a
 * Monday-first month grid (HOS-162 prototype — spanning event bars, replacing
 * the per-day source dots).
 *
 * Two stages:
 *  1. `buildOccupancyEvents` — collapse contiguous same-source rows sharing an
 *     `externalEventId` (or, for `MANUAL`, a contiguous run with the same note)
 *     into a single `{ startKey, endKey, title, source }` event.
 *  2. `layoutWeekBars` — for one week of the grid, clip every event to that
 *     week, resolve each clipped segment's column start/span and its
 *     start/end/continuation flags, and pack overlapping segments into stacked
 *     lanes (greedy interval scheduling).
 *
 * Deliberately framework-free (no React, no i18n, no CSS), mirroring
 * `occupancy-calendar-grid.ts` and `occupancy-row-grouping.ts`, so the span and
 * lane math is unit-testable in isolation.
 *
 * The bar's `title` is the sync-sourced `eventTitle` (the persisted VEVENT
 * `SUMMARY` / Google event summary — HOS-175), falling back to the host's
 * `note` for `MANUAL` blocks, and finally to a per-provider label in the UI
 * when both are absent (Airbnb/Booking feeds that expose no summary).
 */

import type { OwnerAccommodationOccupancy } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { type DateKey, parseDateKey, toDateKey } from './occupancy-calendar-grid';

/** One multi-day occupancy event (an inclusive `startKey..endKey` span). */
export interface OccupancyEvent {
    readonly source: OccupancySourceEnum;
    /** The sync provider's event id, or `null` for `MANUAL` blocks. */
    readonly externalEventId: string | null;
    /** Event title — sync `eventTitle`, else `MANUAL` note, else `null`. */
    readonly title: string | null;
    /** First occupied day, `YYYY-MM-DD`. */
    readonly startKey: DateKey;
    /** Last occupied day (inclusive), `YYYY-MM-DD`. */
    readonly endKey: DateKey;
    /**
     * The checkout day of a synced booking (HOS-3038): the day after its last
     * occupied night. The sync stores nights, so that day has no row and stays
     * free for availability; it is derived here only to DRAW the departure.
     * `null` for `MANUAL` blocks, whose last day is a real blocked day.
     */
    readonly checkoutKey: DateKey | null;
    /** Synced from a calendar no longer connected: the host may free it (HOS-4609). */
    readonly isReleasable: boolean;
}

/**
 * Maximum number of bar lanes rendered per week before the rest collapse into
 * a per-day "+N" overflow indicator. Day cells reserve a FIXED height for this
 * many lanes so every week — and therefore every day cell — is the same height,
 * regardless of how many events that week actually holds.
 */
export const MAX_VISIBLE_LANES = 3;

/** One event clipped to a single week row, positioned by grid column + lane. */
export interface WeekBarSegment {
    readonly event: OccupancyEvent;
    /** 0-based column (Monday = 0) where this segment starts. */
    readonly colStart: number;
    /** Number of columns the segment spans (>= 1). */
    readonly span: number;
    /** True when the event's real start falls in this week (round the left edge). */
    readonly isStart: boolean;
    /**
     * True when the event's real end falls in this week (round the right edge).
     * For a synced booking the real end is its checkout day (HOS-3038).
     */
    readonly isEnd: boolean;
    /**
     * True when this segment's last column is the booking's checkout day
     * (HOS-3038): the strip covers only the first half of that cell, because
     * the day is half occupied and still free for the next guest.
     */
    readonly endsAtCheckout: boolean;
    /** Whether this segment should render the event's text label. */
    readonly showLabel: boolean;
    /** Vertical stacking index within the week (0 = topmost lane). */
    readonly lane: number;
}

/** Returns the local `YYYY-MM-DD` key of the day after `key`. */
function nextDayKey(key: DateKey): DateKey {
    const date = parseDateKey({ dateKey: key });
    date.setDate(date.getDate() + 1);
    return toDateKey({ date });
}

/** Builds one event from a contiguous run of rows of the same booking. */
function buildEvent({
    first,
    last
}: {
    readonly first: OwnerAccommodationOccupancy;
    readonly last: OwnerAccommodationOccupancy;
}): OccupancyEvent {
    return {
        source: first.source,
        externalEventId: first.externalEventId,
        title: first.eventTitle ?? first.note,
        startKey: first.date,
        endKey: last.date,
        isReleasable: first.isReleasable === true,
        checkoutKey: first.source === OccupancySourceEnum.MANUAL ? null : nextDayKey(last.date)
    };
}

/**
 * Collects the checkout days of the given events (HOS-3038).
 *
 * @param params.events - Events built by {@link buildOccupancyEvents}.
 * @returns The set of derived checkout day keys. Whether a day is shown as a
 *   departure is up to the caller: a day that also carries a row is occupied.
 */
export function collectCheckoutKeys({
    events
}: {
    readonly events: readonly OccupancyEvent[];
}): ReadonlySet<DateKey> {
    const keys = new Set<DateKey>();
    for (const event of events) {
        if (event.checkoutKey) keys.add(event.checkoutKey);
    }
    return keys;
}

/**
 * Collapses flat per-day occupancy rows into multi-day event spans.
 *
 * Rows are grouped by `(source, externalEventId)` — or, for `MANUAL` rows
 * (which have no `externalEventId`), by `(MANUAL, note)` — then each group is
 * split into contiguous calendar runs (a gap of more than one day starts a new
 * event). Each run becomes one {@link OccupancyEvent}.
 *
 * @param params - The occupancy rows (any date range, any source mix).
 * @returns The derived events, unsorted.
 */
export function buildOccupancyEvents({
    rows
}: {
    readonly rows: readonly OwnerAccommodationOccupancy[];
}): readonly OccupancyEvent[] {
    const groups = new Map<string, OwnerAccommodationOccupancy[]>();
    for (const row of rows) {
        const groupKey = `${row.source}|${row.externalEventId ?? `m:${row.note ?? ''}`}`;
        const bucket = groups.get(groupKey);
        if (bucket) {
            bucket.push(row);
        } else {
            groups.set(groupKey, [row]);
        }
    }

    const events: OccupancyEvent[] = [];
    for (const bucket of groups.values()) {
        const sorted = [...bucket].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        let runStart = sorted[0];
        let runPrev = sorted[0];
        if (!runStart || !runPrev) continue;
        for (let i = 1; i < sorted.length; i++) {
            const current = sorted[i];
            if (current && current.date === nextDayKey(runPrev.date)) {
                runPrev = current;
                continue;
            }
            events.push(buildEvent({ first: runStart, last: runPrev }));
            if (current) {
                runStart = current;
                runPrev = current;
            }
        }
        events.push(buildEvent({ first: runStart, last: runPrev }));
    }
    return events;
}

/**
 * Lays out the given events as stacked horizontal bar segments for one week
 * of the month grid.
 *
 * Each event that intersects the week is clipped to the week's real (non-pad)
 * columns, then packed into the lowest lane whose right edge does not overlap
 * the segment (greedy interval scheduling). Padding cells (`null`, days
 * outside the viewed month) never carry a segment, so cross-month events clip
 * cleanly at the month boundary.
 *
 * @param params.week - One week of the grid: exactly 7 `Date | null` cells.
 * @param params.events - All month events (already built by {@link buildOccupancyEvents}).
 * @returns The positioned segments plus the number of lanes used (for sizing).
 */
export function layoutWeekBars({
    week,
    events
}: {
    readonly week: readonly (Date | null)[];
    readonly events: readonly OccupancyEvent[];
}): { readonly segments: readonly WeekBarSegment[]; readonly laneCount: number } {
    const colKeys = week.map((date) => (date ? toDateKey({ date }) : null));
    const firstColIndex = colKeys.findIndex((key) => key !== null);
    const lastColIndex = colKeys.reduce((acc, key, i) => (key === null ? acc : i), -1);
    if (firstColIndex === -1 || lastColIndex === -1) {
        return { segments: [], laneCount: 0 };
    }
    const weekStartKey = colKeys[firstColIndex] as DateKey;
    const weekEndKey = colKeys[lastColIndex] as DateKey;

    const clipped: Omit<WeekBarSegment, 'lane'>[] = [];
    for (const event of events) {
        // A synced booking's strip reaches its checkout day (HOS-3038).
        const lastKey = event.checkoutKey ?? event.endKey;
        if (lastKey < weekStartKey || event.startKey > weekEndKey) continue;
        let colStart = -1;
        let colEnd = -1;
        for (let c = 0; c < colKeys.length; c++) {
            const key = colKeys[c];
            if (!key) continue;
            if (key >= event.startKey && key <= lastKey) {
                if (colStart === -1) colStart = c;
                colEnd = c;
            }
        }
        if (colStart === -1) continue;
        const isStart = colKeys[colStart] === event.startKey;
        const isEnd = colKeys[colEnd] === lastKey;
        clipped.push({
            event,
            colStart,
            span: colEnd - colStart + 1,
            isStart,
            isEnd,
            endsAtCheckout: isEnd && event.checkoutKey !== null,
            // Label on the real start, or on a continuation that begins the
            // week (so a multi-week event re-labels itself on each new row).
            showLabel: isStart || colStart === firstColIndex
        });
    }

    // Greedy lane packing: MANUAL events first (so an editable bar always
    // lands in a low, visible lane and can never be hidden behind the "+N"
    // overflow indicator — HOS-175), then earliest-starting, then longest.
    // Trade-off: prepending the manual-first key means the input is no longer
    // strictly start-ordered, so packing is no longer guaranteed lane-minimal —
    // a week can occasionally use one more lane than its true max overlap. That
    // density cost is deliberately accepted to keep manual (editable) bars
    // visible; lanes are still never assigned overlapping segments.
    clipped.sort(
        (a, b) =>
            (a.event.source === OccupancySourceEnum.MANUAL ? 0 : 1) -
                (b.event.source === OccupancySourceEnum.MANUAL ? 0 : 1) ||
            a.colStart - b.colStart ||
            b.span - a.span
    );
    const laneRightEdge: number[] = [];
    const segments: WeekBarSegment[] = clipped.map((segment) => {
        let lane = 0;
        while (lane < laneRightEdge.length && (laneRightEdge[lane] ?? -1) >= segment.colStart) {
            lane++;
        }
        laneRightEdge[lane] = segment.colStart + segment.span - 1;
        return { ...segment, lane };
    });

    return { segments, laneCount: laneRightEdge.length };
}

/** The visible bar segments for a week plus its per-day overflow counts. */
export interface WeekBarOverflow {
    /** Segments that fit inside the visible lane band (rendered as bars). */
    readonly visibleSegments: readonly WeekBarSegment[];
    /**
     * Per-column (0 = Monday .. 6 = Sunday) count of events hidden below the
     * visible band, surfaced as a "+N" indicator on that day. Empty when the
     * week has no overflow.
     */
    readonly overflowByColumn: readonly number[];
}

/**
 * Splits a week's laid-out segments into what fits in the fixed visible lane
 * band and a per-day count of what overflows.
 *
 * When a week uses no more lanes than `maxLanes`, every segment is shown and
 * there is no overflow. When it uses more, the lowest `maxLanes - 1` lanes are
 * shown and the final visible row is reserved for a per-day "+N" indicator that
 * counts every segment pushed below the band. This keeps every day cell the
 * same fixed height (it always reserves `maxLanes` rows) instead of growing
 * with the busiest week.
 *
 * @param params.segments - The week's positioned segments (from {@link layoutWeekBars}).
 * @param params.laneCount - The week's total lane count (from {@link layoutWeekBars}).
 * @param params.maxLanes - Reserved visible lanes. Defaults to {@link MAX_VISIBLE_LANES}.
 * @returns The visible segments and the per-day overflow counts.
 */
export function resolveWeekOverflow({
    segments,
    laneCount,
    maxLanes = MAX_VISIBLE_LANES
}: {
    readonly segments: readonly WeekBarSegment[];
    readonly laneCount: number;
    readonly maxLanes?: number;
}): WeekBarOverflow {
    if (laneCount <= maxLanes) {
        return { visibleSegments: segments, overflowByColumn: [] };
    }
    // Reserve the last visible row for the "+N" indicator.
    const visibleLaneLimit = maxLanes - 1;
    const visibleSegments = segments.filter((segment) => segment.lane < visibleLaneLimit);
    const overflowByColumn = new Array<number>(7).fill(0);
    for (const segment of segments) {
        if (segment.lane < visibleLaneLimit) continue;
        for (let c = segment.colStart; c < segment.colStart + segment.span; c++) {
            overflowByColumn[c] = (overflowByColumn[c] ?? 0) + 1;
        }
    }
    return { visibleSegments, overflowByColumn };
}
