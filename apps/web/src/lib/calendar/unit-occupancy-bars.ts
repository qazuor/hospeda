/**
 * @file unit-occupancy-bars.ts
 * @description The bars of the calendar of a complex or hotel (HOS-55): one per occupancy, that is,
 * the nights in a row of one unit and one origin. Pure.
 *
 * It does not reuse `buildOccupancyEvents`, which ignores the unit and would join two cabins, nor
 * `resolveWeekOverflow`, which reserves the rows of the whole week. Here each day decides: up to
 * {@link MAX_DAY_ROWS} bars, or one less and how many more there are.
 *
 * Only nights are occupied: a stay from the 10th to the 12th takes the 10th and the 11th, and its
 * bar ends on the 11th.
 */

import type { AccommodationOccupancy, OccupancySourceEnum } from '@repo/schemas';
import { nextDayKey } from './occupancy-bar-layout';
import { buildMonthGrid, type DateKey, toDateKey } from './occupancy-calendar-grid';

/** Rows of a day. When they are not enough, the last one tells how many more there are. */
export const MAX_DAY_ROWS = 4;

const DAYS_IN_WEEK = 7;

/** The nights in a row that one unit is taken by one origin. */
export interface UnitOccupancy {
    readonly unitId: string;
    readonly source: OccupancySourceEnum;
    /** The event of the external calendar, or `null` when the owner entered it. */
    readonly externalEventId: string | null;
    /** The title of the external event. */
    readonly title: string | null;
    readonly note: string | null;
    /** First night: the day they arrive. */
    readonly startKey: DateKey;
    /** Last night. */
    readonly endKey: DateKey;
    /** The day they leave. It is free for somebody else to arrive. */
    readonly checkOutKey: DateKey;
}

/** The part of an occupancy drawn without a break in one week. */
export interface UnitBarSegment {
    readonly occupancy: UnitOccupancy;
    /** Column where it starts, `0` for Monday. */
    readonly colStart: number;
    /** How many days it covers. */
    readonly span: number;
    /** Its row in those days, `0` for the first one. */
    readonly row: number;
    /** The occupancy starts here: it is not the rest of a bar cut by the week or the month. */
    readonly isStart: boolean;
    /** The occupancy ends here. */
    readonly isEnd: boolean;
}

/** One day of the calendar. */
export interface UnitCalendarDay {
    readonly date: Date;
    readonly dateKey: DateKey;
    /** Everything that takes a unit that night, drawn or not. */
    readonly occupancies: readonly UnitOccupancy[];
    /** How many of them have no bar that day. */
    readonly hiddenCount: number;
}

/** One week of the calendar. */
export interface UnitCalendarWeek {
    /** Seven days from Monday. `null` before the first of the month. */
    readonly days: readonly (UnitCalendarDay | null)[];
    readonly segments: readonly UnitBarSegment[];
}

/**
 * Joins the nights in a row of the same unit and origin: of the same event when they come from
 * another calendar and, when they do not, with the same note. Two guests in a row that the owner
 * entered with different notes are two stays, as in the calendar of a listing of one unit.
 *
 * @param input.rows - Occupied nights, in any order. The ones without a unit are left out
 * @param input.unitIds - The units to keep, in the order that breaks a tie. Without it, all
 * @returns The occupancies, by arrival and then by unit
 */
export function buildUnitOccupancies({
    rows,
    unitIds
}: {
    readonly rows: readonly AccommodationOccupancy[];
    readonly unitIds?: readonly string[];
}): readonly UnitOccupancy[] {
    const order = unitIds && new Map(unitIds.map((id, index) => [id, index]));
    const open = new Map<string, UnitOccupancy>();
    const occupancies: UnitOccupancy[] = [];
    const nights = [...rows].sort((a, b) => a.date.localeCompare(b.date));
    for (const { unitId, source, externalEventId, eventTitle, note, date } of nights) {
        if (unitId === null || (order && !order.has(unitId))) continue;
        const key = JSON.stringify([
            unitId,
            source,
            externalEventId,
            externalEventId === null ? (note ?? '') : null
        ]);
        const current = open.get(key);
        const isNext = current?.checkOutKey === date;
        if (current && !isNext) occupancies.push(current);
        open.set(key, {
            unitId,
            source,
            externalEventId,
            title: (current && isNext ? current.title : null) ?? eventTitle ?? null,
            note: (current && isNext ? current.note : null) ?? note ?? null,
            startKey: current && isNext ? current.startKey : date,
            endKey: date,
            checkOutKey: nextDayKey(date)
        });
    }
    const position = ({ unitId }: UnitOccupancy): number => order?.get(unitId) ?? 0;
    return [...occupancies, ...open.values()].sort(
        (a, b) =>
            a.startKey.localeCompare(b.startKey) ||
            position(a) - position(b) ||
            a.source.localeCompare(b.source)
    );
}

/** Whether an occupancy takes that night. */
function takesNight({
    occupancy: { startKey, endKey },
    dateKey
}: {
    readonly occupancy: UnitOccupancy;
    readonly dateKey: DateKey;
}): boolean {
    return startKey <= dateKey && dateKey <= endKey;
}

/**
 * Tells whether an occupancy of the days on screen is still going on at a day further away, so the
 * nights that follow have to be read too.
 *
 * @param input.rows - The nights read so far
 * @param input.firstKey - First day on screen
 * @param input.lastKey - Last day on screen
 * @param input.edgeKey - The furthest day read
 */
export function reachesDay({
    rows,
    firstKey,
    lastKey,
    edgeKey
}: {
    readonly rows: readonly AccommodationOccupancy[];
    readonly firstKey: DateKey;
    readonly lastKey: DateKey;
    readonly edgeKey: DateKey;
}): boolean {
    return buildUnitOccupancies({ rows }).some(
        (occupancy) =>
            occupancy.startKey <= lastKey &&
            occupancy.endKey >= firstKey &&
            takesNight({ occupancy, dateKey: edgeKey })
    );
}

/**
 * Gives a row to the occupancies of one day. The ones drawn the day before keep theirs, so a bar
 * does not jump; the rest take the first free one.
 */
function assignRows({
    occupancies,
    previous
}: {
    readonly occupancies: readonly UnitOccupancy[];
    readonly previous: ReadonlyMap<UnitOccupancy, number>;
}): ReadonlyMap<UnitOccupancy, number> {
    const limit = occupancies.length > MAX_DAY_ROWS ? MAX_DAY_ROWS - 1 : MAX_DAY_ROWS;
    const rows = new Map<UnitOccupancy, number>();
    for (const occupancy of occupancies) {
        const row = previous.get(occupancy);
        if (row !== undefined && row < limit) rows.set(occupancy, row);
    }
    const taken = new Set(rows.values());
    const free = Array.from({ length: limit }, (_, row) => row).filter((row) => !taken.has(row));
    for (const occupancy of occupancies) {
        if (rows.has(occupancy)) continue;
        const row = free.shift();
        if (row === undefined) break;
        rows.set(occupancy, row);
    }
    return rows;
}

/** Lays out one week. */
function buildWeek({
    dates,
    occupancies
}: {
    readonly dates: readonly (Date | null)[];
    readonly occupancies: readonly UnitOccupancy[];
}): UnitCalendarWeek {
    const segments: UnitBarSegment[] = [];
    let previous: ReadonlyMap<UnitOccupancy, number> = new Map();
    const days = dates.map((date, column): UnitCalendarDay | null => {
        if (!date) return null;
        const dateKey = toDateKey({ date });
        const present = occupancies.filter((occupancy) => takesNight({ occupancy, dateKey }));
        const rows = assignRows({ occupancies: present, previous });
        for (const [occupancy, row] of rows) {
            const isEnd = occupancy.endKey === dateKey;
            const index = segments.findIndex(
                (segment) =>
                    segment.occupancy === occupancy &&
                    segment.row === row &&
                    segment.colStart + segment.span === column
            );
            const segment = segments[index];
            if (segment) segments[index] = { ...segment, span: segment.span + 1, isEnd };
            else {
                const isStart = occupancy.startKey === dateKey;
                segments.push({ occupancy, colStart: column, span: 1, row, isStart, isEnd });
            }
        }
        previous = rows;
        return { date, dateKey, occupancies: present, hiddenCount: present.length - rows.size };
    });
    return { days, segments };
}

/**
 * Builds the calendar of a month: its weeks, with the bars of each one.
 *
 * @param input.rows - Occupied nights. Bring the whole stays that cross the edges of the month, or
 *   they look as if they started or ended there
 * @param input.month - Any day of the month
 * @param input.unitIds - The units to show, in order
 */
export function buildOccupancyBars({
    rows,
    month,
    unitIds
}: {
    readonly rows: readonly AccommodationOccupancy[];
    readonly month: Date;
    readonly unitIds?: readonly string[];
}): readonly UnitCalendarWeek[] {
    const occupancies = buildUnitOccupancies({ rows, unitIds });
    const cells = buildMonthGrid({ month });
    return Array.from({ length: cells.length / DAYS_IN_WEEK }, (_, week) =>
        buildWeek({
            dates: cells.slice(week * DAYS_IN_WEEK, (week + 1) * DAYS_IN_WEEK),
            occupancies
        })
    );
}

/** How taken a day is. */
export interface UnitDayUse {
    /** Units taken that night, rentable or not. */
    readonly busyCount: number;
    /** Rentable units nobody has that night. */
    readonly freeCount: number;
    /** Every rentable unit is taken. Never without rentable units. */
    readonly isFull: boolean;
}

/**
 * Counts the units taken and free on a day.
 *
 * @param input.occupancies - What takes a unit that night
 * @param input.rentableIds - The units that can be rented: the others do not keep a day open
 */
export function resolveUnitDayUse({
    occupancies,
    rentableIds
}: {
    readonly occupancies: readonly UnitOccupancy[];
    readonly rentableIds: readonly string[];
}): UnitDayUse {
    const busy = new Set(occupancies.map(({ unitId }) => unitId));
    const freeCount = rentableIds.filter((id) => !busy.has(id)).length;
    return {
        busyCount: busy.size,
        freeCount,
        isFull: rentableIds.length > 0 && freeCount === 0
    };
}
