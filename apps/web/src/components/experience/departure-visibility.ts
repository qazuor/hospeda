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
