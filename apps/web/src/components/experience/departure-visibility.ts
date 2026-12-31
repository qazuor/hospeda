import {
    areAllDeparturesFull,
    argentinaMonthDay,
    isInSeason
} from '@/lib/experience/departure-state';
import { publishSoldOut } from '@/lib/experience/sold-out-store';

/** Determines which departures from cached HTML are still upcoming at the given time. */
export function getDepartureVisibility({
    startsAt,
    now
}: {
    readonly startsAt: readonly string[];
    readonly now: number;
}): { readonly visibleRows: readonly boolean[]; readonly showSection: boolean } {
    const visibleRows = startsAt.map((value) => Date.parse(value) > now);
    return { visibleRows, showSection: visibleRows.some(Boolean) };
}

/**
 * Re-decides, over cached HTML, what depends on the current time: past rows,
 * the «no seats left» notice and the out-of-season notice. A section with a
 * season stays even without upcoming departures.
 */
export function refreshDepartureSection({
    document,
    now
}: {
    readonly document: Document;
    readonly now: Date;
}): void {
    const section = document.querySelector<HTMLElement>('[data-experience-departures]');
    if (!section) return;

    const rows = Array.from(section.querySelectorAll<HTMLElement>('[data-starts-at]'));
    const departures = rows.map((row) => ({
        startsAt: row.dataset.startsAt ?? '',
        full: row.dataset.full !== undefined
    }));
    const { visibleRows, showSection } = getDepartureVisibility({
        startsAt: departures.map((row) => row.startsAt),
        now: now.getTime()
    });
    rows.forEach((row, index) => {
        row.hidden = !visibleRows[index];
    });
    section.hidden = !showSection && section.dataset.hasSeason === undefined;

    const soldOut = section.querySelector<HTMLElement>('[data-departures-soldout]');
    const allFull = areAllDeparturesFull({ departures, now: now.getTime() });
    if (soldOut) soldOut.hidden = !allFull;
    publishSoldOut({ document, soldOut: allFull });

    const notice = section.querySelector<HTMLElement>('[data-season-start]');
    if (notice) {
        notice.hidden = isInSeason({
            start: notice.dataset.seasonStart ?? '',
            end: notice.dataset.seasonEnd ?? '',
            monthDay: argentinaMonthDay({ now })
        });
    }
}

/** Longest single wait; also far below the `setTimeout` limit (2^31-1 ms). */
const MAX_CLOCK_DELAY_MS = 24 * 60 * 60 * 1000;
let clockUsers = 0;
let clockTimer: ReturnType<typeof setTimeout> | undefined;

/** Waits for the next listed departure to start, refreshes and waits again. */
function scheduleNextStart(document: Document): void {
    clearTimeout(clockTimer);
    const now = Date.now();
    const upcoming = Array.from(
        document.querySelectorAll<HTMLElement>('[data-experience-departures] [data-starts-at]'),
        (row) => Date.parse(row.dataset.startsAt ?? '')
    ).filter((value) => value > now);
    if (upcoming.length === 0) return;
    clockTimer = setTimeout(
        () => {
            refreshDepartureSection({ document, now: new Date() });
            scheduleNextStart(document);
        },
        Math.min(Math.min(...upcoming) - now, MAX_CLOCK_DELAY_MS)
    );
}

/**
 * Keeps an open tab honest: re-runs the refresh each time the clock crosses a
 * departure's start. One shared timer; the returned function releases it.
 */
export function watchDepartureClock({ document }: { readonly document: Document }): () => void {
    clockUsers += 1;
    // A departure may have started since the last refresh (Astro's runs before
    // the island hydrates), and a view transition swaps the rows.
    refreshDepartureSection({ document, now: new Date() });
    scheduleNextStart(document);
    return () => {
        clockUsers -= 1;
        if (clockUsers === 0) clearTimeout(clockTimer);
    };
}
