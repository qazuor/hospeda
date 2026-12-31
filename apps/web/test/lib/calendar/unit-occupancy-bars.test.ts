/**
 * @file unit-occupancy-bars.test.ts
 * @description The bars of the calendar of a complex or hotel (HOS-55, U8.1).
 */

import {
    type AccommodationOccupancy,
    listOccupancyNights,
    OccupancySourceEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { listRentableUnits } from '@/components/host/editor/units/unit-group-status';
import {
    buildOccupancyBars,
    buildUnitOccupancies,
    reachesDay,
    resolveUnitDayUse,
    type UnitCalendarWeek
} from '@/lib/calendar/unit-occupancy-bars';

const { MANUAL, AIRBNB } = OccupancySourceEnum;
/** January 2026 starts on a Thursday. */
const JANUARY = new Date(2026, 0, 1);

/** The nights of a stay, as the API lists them: `to` is the day they leave. */
function stay(
    unitId: string | null,
    from: string,
    to: string,
    changes: Partial<AccommodationOccupancy> = {}
): AccommodationOccupancy[] {
    return listOccupancyNights({ from, to }).map((date) => ({
        id: `${unitId}-${date}`,
        accommodationId: 'listing',
        unitId,
        date,
        isBlocked: true,
        source: MANUAL,
        externalEventId: null,
        eventTitle: null,
        note: null,
        createdById: 'owner',
        createdAt: new Date(0),
        updatedAt: new Date(0),
        ...changes
    }));
}

const spans = (rows: readonly AccommodationOccupancy[]) =>
    buildUnitOccupancies({ rows }).map(({ unitId, startKey, checkOutKey }) => [
        unitId,
        startKey,
        checkOutKey
    ]);

/** What a day shows: its bars by row, and how many more there are. */
function dayOf(weeks: readonly UnitCalendarWeek[], dateKey: string) {
    for (const { days, segments } of weeks) {
        const column = days.findIndex((day) => day?.dateKey === dateKey);
        const day = days[column];
        if (!day) continue;
        const bars = segments.filter(
            ({ colStart, span }) => colStart <= column && column < colStart + span
        );
        return {
            rows: Object.fromEntries(bars.map(({ row, occupancy }) => [row, occupancy.unitId])),
            hidden: day.hiddenCount
        };
    }
    throw new Error(`${dateKey} is not on screen`);
}

describe('buildUnitOccupancies', () => {
    it('takes the nights of the 10th and the 11th for a stay from the 10th to the 12th', () => {
        const [occupancy] = buildUnitOccupancies({ rows: stay('a', '2026-01-10', '2026-01-12') });
        expect(occupancy).toMatchObject({
            startKey: '2026-01-10',
            endKey: '2026-01-11',
            checkOutKey: '2026-01-12'
        });
    });

    it('never joins two units, nor two origins of one unit', () => {
        const rows = [
            ...stay('a', '2026-01-10', '2026-01-12'),
            ...stay('b', '2026-01-10', '2026-01-12'),
            ...stay('a', '2026-01-12', '2026-01-14', { source: AIRBNB, externalEventId: 'x' })
        ];
        expect(spans(rows)).toEqual([
            ['a', '2026-01-10', '2026-01-12'],
            ['b', '2026-01-10', '2026-01-12'],
            ['a', '2026-01-12', '2026-01-14']
        ]);
    });

    it('splits a gap, and two events of the same calendar that touch', () => {
        const event = (externalEventId: string) => ({ source: AIRBNB, externalEventId });
        const rows = [
            ...stay('a', '2026-01-12', '2026-01-14', event('second')),
            ...stay('a', '2026-01-10', '2026-01-12', event('first')),
            ...stay('b', '2026-01-10', '2026-01-11'),
            ...stay('b', '2026-01-12', '2026-01-13')
        ];
        expect(spans(rows)).toHaveLength(4);
    });

    it('splits two guests in a row that the owner entered with different notes', () => {
        const rows = [
            ...stay('a', '2026-01-10', '2026-01-12', { note: 'Pérez' }),
            ...stay('a', '2026-01-12', '2026-01-14', { note: 'Gómez' })
        ];
        expect(buildUnitOccupancies({ rows })).toMatchObject([
            { startKey: '2026-01-10', checkOutKey: '2026-01-12', note: 'Pérez' },
            { startKey: '2026-01-12', checkOutKey: '2026-01-14', note: 'Gómez' }
        ]);
    });

    it.each(['Pérez', null])('joins what the owner entered in a row with the note %s', (note) => {
        const rows = [
            ...stay('a', '2026-01-10', '2026-01-12', { note }),
            ...stay('a', '2026-01-12', '2026-01-14', { note })
        ];
        expect(buildUnitOccupancies({ rows })).toMatchObject([
            { startKey: '2026-01-10', checkOutKey: '2026-01-14', note }
        ]);
    });

    it('keeps an event of another calendar in one piece, whatever its notes', () => {
        const event = { source: AIRBNB, externalEventId: 'x' };
        const rows = [
            ...stay('a', '2026-01-10', '2026-01-12', { ...event, note: null }),
            ...stay('a', '2026-01-12', '2026-01-14', { ...event, note: 'Late' })
        ];
        expect(spans(rows)).toEqual([['a', '2026-01-10', '2026-01-14']]);
    });

    it.each([
        ['the end of a month', '2026-01-30', '2026-02-02'],
        ['a February of 28 days', '2026-02-27', '2026-03-02'],
        ['a leap February', '2028-02-28', '2028-03-02'],
        ['the end of the year', '2026-12-30', '2027-01-03']
    ])('crosses %s in one piece', (_, from, to) => {
        expect(spans(stay('a', from, to))).toEqual([['a', from, to]]);
    });

    it('leaves out the nights without a unit and the units not asked for', () => {
        const rows = [
            ...stay(null, '2026-01-10', '2026-01-12'),
            ...stay('a', '2026-01-10', '2026-01-12'),
            ...stay('b', '2026-01-10', '2026-01-12')
        ];
        expect(buildUnitOccupancies({ rows, unitIds: ['b'] }).map(({ unitId }) => unitId)).toEqual([
            'b'
        ]);
    });
});

describe('buildOccupancyBars', () => {
    it('shows the whole month, in weeks from Monday', () => {
        const weeks = buildOccupancyBars({ rows: [], month: JANUARY });
        expect(weeks).toHaveLength(5);
        expect(weeks[0]?.days.map((day) => day?.dateKey ?? null)).toEqual([
            null,
            null,
            null,
            '2026-01-01',
            '2026-01-02',
            '2026-01-03',
            '2026-01-04'
        ]);
        expect(weeks[4]?.days[5]?.dateKey).toBe('2026-01-31');
    });

    it('cuts a bar at the end of the week and goes on in the next one', () => {
        const weeks = buildOccupancyBars({
            rows: stay('a', '2026-01-10', '2026-01-14'),
            month: JANUARY
        });
        expect(weeks[1]?.segments).toMatchObject([
            { colStart: 5, span: 2, isStart: true, isEnd: false }
        ]);
        expect(weeks[2]?.segments).toMatchObject([
            { colStart: 0, span: 2, isStart: false, isEnd: true }
        ]);
    });

    it('leaves open the ends of a stay that crosses the edges of the month', () => {
        const weeks = buildOccupancyBars({
            rows: stay('a', '2025-12-28', '2026-02-20'),
            month: JANUARY
        });
        expect(weeks[0]?.segments).toMatchObject([{ colStart: 3, span: 4, isStart: false }]);
        expect(weeks[4]?.segments).toMatchObject([{ colStart: 0, span: 7, isEnd: false }]);
    });

    it('lets somebody else arrive the day a unit is left', () => {
        const weeks = buildOccupancyBars({
            rows: stay('a', '2026-01-06', '2026-01-08'),
            month: JANUARY
        });
        expect(dayOf(weeks, '2026-01-07').rows).toEqual({ 0: 'a' });
        expect(dayOf(weeks, '2026-01-08').rows).toEqual({});
    });

    const taken = (count: number, from: string, to: string) =>
        Array.from({ length: count }, (_, index) => stay(`u${index}`, from, to)).flat();

    it('draws 4 occupancies, and for 6 draws 3 and tells there are 3 more', () => {
        const four = buildOccupancyBars({
            rows: taken(4, '2026-01-06', '2026-01-07'),
            month: JANUARY
        });
        expect(dayOf(four, '2026-01-06')).toEqual({
            rows: { 0: 'u0', 1: 'u1', 2: 'u2', 3: 'u3' },
            hidden: 0
        });
        const six = buildOccupancyBars({
            rows: taken(6, '2026-01-06', '2026-01-07'),
            month: JANUARY
        });
        expect(dayOf(six, '2026-01-06')).toEqual({
            rows: { 0: 'u0', 1: 'u1', 2: 'u2' },
            hidden: 3
        });
    });

    it('keeps the row of a bar while it lasts, and draws the hidden ones once there is room', () => {
        const rows = [
            ...taken(3, '2026-01-05', '2026-01-06'),
            ...stay('long', '2026-01-05', '2026-01-08'),
            ...stay('other', '2026-01-05', '2026-01-08'),
            ...stay('new', '2026-01-07', '2026-01-08')
        ];
        const weeks = buildOccupancyBars({
            rows,
            month: JANUARY,
            unitIds: ['u0', 'long', 'u1', 'u2', 'other', 'new']
        });
        expect(dayOf(weeks, '2026-01-05')).toEqual({
            rows: { 0: 'u0', 1: 'long', 2: 'u1' },
            hidden: 2
        });
        expect(dayOf(weeks, '2026-01-06')).toEqual({ rows: { 0: 'other', 1: 'long' }, hidden: 0 });
        expect(dayOf(weeks, '2026-01-07')).toEqual({
            rows: { 0: 'other', 1: 'long', 2: 'new' },
            hidden: 0
        });
        const long = weeks[1]?.segments.filter(({ occupancy }) => occupancy.unitId === 'long');
        expect(long).toMatchObject([{ colStart: 0, span: 3, row: 1, isStart: true, isEnd: true }]);
    });

    it('moves the bar of the last row when that day needs it to tell how many more there are', () => {
        const rows = [
            ...taken(3, '2026-01-05', '2026-01-06'),
            ...stay('x', '2026-01-05', '2026-01-07'),
            ...Array.from({ length: 5 }, (_, n) => stay(`v${n}`, '2026-01-06', '2026-01-07')).flat()
        ];
        const weeks = buildOccupancyBars({ rows, month: JANUARY });
        expect(dayOf(weeks, '2026-01-05').rows[3]).toBe('x');
        expect(dayOf(weeks, '2026-01-06')).toEqual({
            rows: { 0: 'x', 1: 'v0', 2: 'v1' },
            hidden: 3
        });
    });
});

describe('reachesDay', () => {
    const shown = { firstKey: '2026-01-01', lastKey: '2026-02-01', edgeKey: '2026-04-01' };

    it('follows a stay of the month, not somebody else who is there by then', () => {
        const other = stay('b', '2026-03-20', '2026-04-10');
        expect(reachesDay({ rows: other, ...shown })).toBe(false);
        const long = stay('a', '2026-01-20', '2026-04-02');
        expect(reachesDay({ rows: [...other, ...long], ...shown })).toBe(true);
    });
});

describe('resolveUnitDayUse', () => {
    type Unit = Parameters<typeof listRentableUnits>[0]['units'][number] & { readonly id: string };
    const units = (count: number, unit: Omit<Unit, 'id'>, prefix = 'u'): Unit[] =>
        Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, ...unit }));
    const published = { status: 'PUBLISHED', outOfService: false } as const;

    /** How taken a day is when the units `u0`… up to `busy` have somebody. */
    function useOf(all: readonly Unit[], busy: number, publicationStatus = 'PUBLISHED') {
        const rows = Array.from({ length: busy }, (_, index) =>
            stay(`u${index}`, '2026-01-10', '2026-01-11')
        ).flat();
        return resolveUnitDayUse({
            occupancies: buildUnitOccupancies({ rows }),
            rentableIds: listRentableUnits({ units: all, publicationStatus }).map(({ id }) => id)
        });
    }

    it('is full with 12 of 12, not with 11', () => {
        const twelve = units(12, published);
        expect(useOf(twelve, 11)).toEqual({ busyCount: 11, freeCount: 1, isFull: false });
        expect(useOf(twelve, 12)).toEqual({ busyCount: 12, freeCount: 0, isFull: true });
    });

    it.each([
        ['in repair', { status: 'PUBLISHED', outOfService: true }],
        ['not published', { status: 'DRAFT', outOfService: false }],
        ['stored by the plan', { status: 'STORED', outOfService: false }]
    ] as const)('does not wait for a unit %s', (_, unit) => {
        const all = [...units(11, published), ...units(1, unit, 'out')];
        expect(useOf(all, 10).isFull).toBe(false);
        expect(useOf(all, 11).isFull).toBe(true);
    });

    it('waits for every unit in service while the listing is not published', () => {
        const all = [
            ...units(3, { status: 'DRAFT', outOfService: false }),
            ...units(1, { status: 'DRAFT', outOfService: true }, 'out')
        ];
        expect(useOf(all, 2, 'DRAFT').isFull).toBe(false);
        expect(useOf(all, 3, 'DRAFT').isFull).toBe(true);
    });

    it('is never full without units to rent', () => {
        expect(useOf([], 0).isFull).toBe(false);
        expect(useOf(units(1, { status: 'DRAFT', outOfService: false }), 1).isFull).toBe(false);
    });

    it('counts once a unit taken by two calendars', () => {
        const rows = [
            ...stay('u0', '2026-01-10', '2026-01-11'),
            ...stay('u0', '2026-01-10', '2026-01-11', { source: AIRBNB, externalEventId: 'x' })
        ];
        expect(
            resolveUnitDayUse({
                occupancies: buildUnitOccupancies({ rows }),
                rentableIds: ['u0', 'u1']
            })
        ).toEqual({ busyCount: 1, freeCount: 1, isFull: false });
    });
});
