/**
 * @file occupancy-bar-layout.test.ts
 * @description Unit tests for the HOS-162 spanning-bar layout helpers:
 * `buildOccupancyEvents` (per-day rows -> multi-day event spans) and
 * `layoutWeekBars` (events -> per-week positioned + lane-packed segments).
 */

import type { AccommodationOccupancy } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildOccupancyEvents,
    collectCheckoutKeys,
    layoutWeekBars,
    MAX_VISIBLE_LANES,
    resolveWeekOverflow,
    type WeekBarSegment
} from '@/lib/calendar/occupancy-bar-layout';
import { buildMonthGrid } from '@/lib/calendar/occupancy-calendar-grid';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function row({
    date,
    source,
    externalEventId = null,
    note = null,
    eventTitle = null
}: {
    date: string;
    source: OccupancySourceEnum;
    externalEventId?: string | null;
    note?: string | null;
    eventTitle?: string | null;
}): AccommodationOccupancy {
    return {
        id: `occ-${source}-${date}`,
        accommodationId: 'acc-1',
        unitId: null,
        date,
        isBlocked: true,
        source,
        externalEventId,
        eventTitle,
        note,
        createdById: 'user-1',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z')
    } as AccommodationOccupancy;
}

/** A Monday-first week of real Dates, e.g. weekOf('2026-08-03') = Mon 3 .. Sun 9. */
function weekOf(mondayKey: string): (Date | null)[] {
    const [y, m, d] = mondayKey.split('-').map(Number);
    const days: (Date | null)[] = [];
    for (let i = 0; i < 7; i++) {
        days.push(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + i));
    }
    return days;
}

// ---------------------------------------------------------------------------
// buildOccupancyEvents
// ---------------------------------------------------------------------------

describe('buildOccupancyEvents', () => {
    it('collapses contiguous same-source rows sharing an externalEventId into one span', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-13',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1',
                    note: 'Airbnb'
                }),
                row({
                    date: '2026-08-14',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1',
                    note: 'Airbnb'
                }),
                row({
                    date: '2026-08-15',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1',
                    note: 'Airbnb'
                })
            ]
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            source: OccupancySourceEnum.AIRBNB,
            externalEventId: 'a1',
            title: 'Airbnb',
            startKey: '2026-08-13',
            endKey: '2026-08-15'
        });
    });

    it('splits a date gap in the same event id into two separate spans', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-13',
                    source: OccupancySourceEnum.BOOKING,
                    externalEventId: 'b1'
                }),
                row({
                    date: '2026-08-14',
                    source: OccupancySourceEnum.BOOKING,
                    externalEventId: 'b1'
                }),
                // gap on the 15th
                row({
                    date: '2026-08-16',
                    source: OccupancySourceEnum.BOOKING,
                    externalEventId: 'b1'
                })
            ]
        });
        expect(events).toHaveLength(2);
        const ranges = events.map((e) => [e.startKey, e.endKey]).sort();
        expect(ranges).toEqual([
            ['2026-08-13', '2026-08-14'],
            ['2026-08-16', '2026-08-16']
        ]);
    });

    it('keeps MANUAL runs with different notes as separate events', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-04',
                    source: OccupancySourceEnum.MANUAL,
                    note: 'Mantenimiento'
                }),
                row({
                    date: '2026-08-05',
                    source: OccupancySourceEnum.MANUAL,
                    note: 'Mantenimiento'
                }),
                row({ date: '2026-08-06', source: OccupancySourceEnum.MANUAL, note: 'Otra cosa' })
            ]
        });
        expect(events).toHaveLength(2);
        expect(events.find((e) => e.title === 'Mantenimiento')).toMatchObject({
            startKey: '2026-08-04',
            endKey: '2026-08-05'
        });
        expect(events.find((e) => e.title === 'Otra cosa')).toMatchObject({
            startKey: '2026-08-06',
            endKey: '2026-08-06'
        });
    });

    it('emits one event per source when two sources overlap the same dates', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({ date: '2026-08-15', source: OccupancySourceEnum.MANUAL, note: 'block' }),
                row({
                    date: '2026-08-15',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1'
                })
            ]
        });
        expect(events).toHaveLength(2);
        expect(events.map((e) => e.source).sort()).toEqual(
            [OccupancySourceEnum.AIRBNB, OccupancySourceEnum.MANUAL].sort()
        );
    });

    it('prefers the sync eventTitle over note for the bar title (HOS-175)', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-13',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g1',
                    eventTitle: 'Familia Pérez',
                    note: 'ignored note'
                })
            ]
        });
        expect(events).toHaveLength(1);
        expect(events[0]?.title).toBe('Familia Pérez');
    });

    it('falls back to note when eventTitle is absent (MANUAL blocks)', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-04',
                    source: OccupancySourceEnum.MANUAL,
                    note: 'Bloqueo por mantenimiento'
                })
            ]
        });
        expect(events[0]?.title).toBe('Bloqueo por mantenimiento');
    });
});

// ---------------------------------------------------------------------------
// layoutWeekBars
// ---------------------------------------------------------------------------

describe('layoutWeekBars', () => {
    it('places a single in-week event as one segment with correct columns and end flags', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({ date: '2026-08-04', source: OccupancySourceEnum.MANUAL, note: 'x' }),
                row({ date: '2026-08-06', source: OccupancySourceEnum.MANUAL, note: 'x' }),
                row({ date: '2026-08-05', source: OccupancySourceEnum.MANUAL, note: 'x' })
            ]
        });
        const { segments, laneCount } = layoutWeekBars({ week: weekOf('2026-08-03'), events });
        expect(segments).toHaveLength(1);
        // Mon=0: 4th is Tue(1), 6th is Thu(3) -> colStart 1, span 3.
        expect(segments[0]).toMatchObject({ colStart: 1, span: 3, isStart: true, isEnd: true });
        expect(laneCount).toBe(1);
    });

    it('clips a cross-week event: first week has no end cap, spilled week has no start cap', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-08',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g1'
                }),
                row({
                    date: '2026-08-09',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g1'
                }),
                row({
                    date: '2026-08-10',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g1'
                }),
                row({
                    date: '2026-08-11',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g1'
                })
            ]
        });
        // Week 1: Mon 3 .. Sun 9 -> event covers Sat 8, Sun 9 (cols 5,6).
        const week1 = layoutWeekBars({ week: weekOf('2026-08-03'), events });
        expect(week1.segments).toHaveLength(1);
        expect(week1.segments[0]).toMatchObject({
            colStart: 5,
            span: 2,
            isStart: true,
            isEnd: false
        });
        // Week 2: Mon 10 .. Sun 16 -> event covers Mon 10, Tue 11 (cols 0,1) and
        // reaches Wed 12, its checkout day (col 2, HOS-3038).
        const week2 = layoutWeekBars({ week: weekOf('2026-08-10'), events });
        expect(week2.segments[0]).toMatchObject({
            colStart: 0,
            span: 3,
            isStart: false,
            isEnd: true
        });
    });

    it('stacks overlapping events into separate lanes', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-13',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1'
                }),
                row({
                    date: '2026-08-14',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1'
                }),
                row({
                    date: '2026-08-15',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a1'
                }),
                row({ date: '2026-08-14', source: OccupancySourceEnum.MANUAL, note: 'm' }),
                row({ date: '2026-08-15', source: OccupancySourceEnum.MANUAL, note: 'm' })
            ]
        });
        const { segments, laneCount } = layoutWeekBars({ week: weekOf('2026-08-10'), events });
        expect(segments).toHaveLength(2);
        expect(laneCount).toBe(2);
        expect(new Set(segments.map((s) => s.lane))).toEqual(new Set([0, 1]));
    });

    it('ignores an event that only overlaps out-of-month padding cells', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-07-30',
                    source: OccupancySourceEnum.OTHER,
                    externalEventId: 'o1'
                })
            ]
        });
        // Week of Aug 3 has no July cells at all -> no segment.
        const { segments, laneCount } = layoutWeekBars({ week: weekOf('2026-08-03'), events });
        expect(segments).toHaveLength(0);
        expect(laneCount).toBe(0);
    });

    it('returns nothing for an all-padding week', () => {
        const events = buildOccupancyEvents({
            rows: [row({ date: '2026-08-15', source: OccupancySourceEnum.MANUAL, note: 'm' })]
        });
        const { segments, laneCount } = layoutWeekBars({
            week: [null, null, null, null, null, null, null],
            events
        });
        expect(segments).toHaveLength(0);
        expect(laneCount).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// resolveWeekOverflow
// ---------------------------------------------------------------------------

/** Builds a minimal segment; only the fields overflow logic reads matter. */
function segment({
    lane,
    colStart,
    span
}: {
    lane: number;
    colStart: number;
    span: number;
}): WeekBarSegment {
    return {
        event: {
            source: OccupancySourceEnum.MANUAL,
            externalEventId: null,
            title: null,
            startKey: '2026-08-10',
            endKey: '2026-08-10'
        },
        colStart,
        span,
        isStart: true,
        isEnd: true,
        showLabel: true,
        lane
    };
}

describe('resolveWeekOverflow', () => {
    it('shows every segment and reports no overflow when lanes fit', () => {
        const segments = [
            segment({ lane: 0, colStart: 1, span: 2 }),
            segment({ lane: 1, colStart: 3, span: 1 })
        ];
        const result = resolveWeekOverflow({ segments, laneCount: 2 });
        expect(result.visibleSegments).toEqual(segments);
        expect(result.overflowByColumn).toEqual([]);
    });

    it('shows exactly the top MAX lanes when the week fills them exactly', () => {
        const segments = [
            segment({ lane: 0, colStart: 2, span: 1 }),
            segment({ lane: 1, colStart: 2, span: 1 }),
            segment({ lane: 2, colStart: 2, span: 1 })
        ];
        const result = resolveWeekOverflow({ segments, laneCount: MAX_VISIBLE_LANES });
        expect(result.visibleSegments).toHaveLength(MAX_VISIBLE_LANES);
        expect(result.overflowByColumn).toEqual([]);
    });

    it('collapses events beyond MAX into a per-day "+N" count on each covered day', () => {
        // 5 overlapping single-day events on Wednesday (col 2) -> lanes 0..4.
        const events = buildOccupancyEvents({
            rows: [
                row({ date: '2026-08-12', source: OccupancySourceEnum.MANUAL, note: 'm' }),
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g'
                }),
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a'
                }),
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.BOOKING,
                    externalEventId: 'b'
                }),
                row({ date: '2026-08-12', source: OccupancySourceEnum.OTHER, externalEventId: 'o' })
            ]
        });
        const { segments, laneCount } = layoutWeekBars({ week: weekOf('2026-08-10'), events });
        expect(laneCount).toBe(5);

        const result = resolveWeekOverflow({ segments, laneCount });
        // Reserves the last visible row -> shows MAX-1 bars.
        expect(result.visibleSegments).toHaveLength(MAX_VISIBLE_LANES - 1);
        expect(result.visibleSegments.every((s) => s.lane < MAX_VISIBLE_LANES - 1)).toBe(true);
        // 5 total - (MAX-1) shown = 3 hidden, all on Wednesday (col 2).
        expect(result.overflowByColumn[2]).toBe(5 - (MAX_VISIBLE_LANES - 1));
        // The hidden sync bars are bookings, so they also reach Thursday, their
        // checkout day (HOS-3038).
        expect(result.overflowByColumn[3]).toBe(5 - (MAX_VISIBLE_LANES - 1));
        expect(result.overflowByColumn.filter((n) => n > 0)).toHaveLength(2);
    });

    it('counts a multi-day hidden segment on every column it covers', () => {
        const segments = [
            segment({ lane: 0, colStart: 0, span: 7 }),
            segment({ lane: 1, colStart: 0, span: 7 }),
            segment({ lane: 2, colStart: 1, span: 2 }), // hidden, covers cols 1-2
            segment({ lane: 3, colStart: 2, span: 1 }) // hidden, covers col 2
        ];
        const result = resolveWeekOverflow({ segments, laneCount: 4 });
        expect(result.visibleSegments).toHaveLength(MAX_VISIBLE_LANES - 1);
        expect(result.overflowByColumn[1]).toBe(1);
        expect(result.overflowByColumn[2]).toBe(2);
        expect(result.overflowByColumn[0]).toBe(0);
    });

    it('keeps a MANUAL bar in a visible lane even when sync events would overflow (HOS-175)', () => {
        // manual + 3 sync events all blocking the same day -> 4 lanes. The
        // manual bar must land in a low visible lane (never behind the "+N").
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'g'
                }),
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a'
                }),
                row({ date: '2026-08-12', source: OccupancySourceEnum.MANUAL, note: 'm' }),
                row({
                    date: '2026-08-12',
                    source: OccupancySourceEnum.BOOKING,
                    externalEventId: 'b'
                })
            ]
        });
        const { segments, laneCount } = layoutWeekBars({ week: weekOf('2026-08-10'), events });
        expect(laneCount).toBe(4);

        const manual = segments.find((s) => s.event.source === OccupancySourceEnum.MANUAL);
        expect(manual?.lane).toBe(0); // manual-first packing → lowest lane

        const { visibleSegments } = resolveWeekOverflow({ segments, laneCount });
        expect(visibleSegments.some((s) => s.event.source === OccupancySourceEnum.MANUAL)).toBe(
            true
        );
    });
});

describe('stay crossing month end (HOS-3023)', () => {
    const days = [
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
        '2027-01-01',
        '2027-01-02'
    ];
    const events = buildOccupancyEvents({
        rows: days.map((date) =>
            row({ date, source: OccupancySourceEnum.GOOGLE_CALENDAR, externalEventId: 'gisela' })
        )
    });

    it('continues the bar into the next-month cells of the last week of December', () => {
        const grid = buildMonthGrid({ month: new Date(2026, 11, 1) });
        const lastWeek = grid.slice(-7);
        const { segments } = layoutWeekBars({ week: lastWeek, events });
        expect(segments).toHaveLength(1);
        const [segment] = segments;
        // Mon 28 .. Sun 3 Jan: the whole week, ending on the checkout day (HOS-3038).
        expect(segment?.colStart).toBe(0);
        expect(segment?.span).toBe(7);
        expect(segment?.isStart).toBe(true);
        expect(segment?.isEnd).toBe(true);
    });

    it('does not cut the bar at the 31st', () => {
        const grid = buildMonthGrid({ month: new Date(2026, 11, 1) });
        const { segments } = layoutWeekBars({ week: grid.slice(-7), events });
        expect((segments[0]?.colStart ?? 0) + (segments[0]?.span ?? 0)).toBe(7);
    });
});

describe('checkout day of a synced booking (HOS-3038)', () => {
    const nights = [
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
        '2027-01-01',
        '2027-01-02'
    ];
    const gisela = nights.map((date) =>
        row({ date, source: OccupancySourceEnum.GOOGLE_CALENDAR, externalEventId: 'gisela' })
    );
    const lastWeekOfDecember = () => buildMonthGrid({ month: new Date(2026, 11, 1) }).slice(-7);

    it('derives the checkout day as the day after the last night, without adding a row', () => {
        const input = [...gisela];
        const events = buildOccupancyEvents({ rows: input });

        expect(events).toHaveLength(1);
        expect(events[0]?.endKey).toBe('2027-01-02');
        expect(events[0]?.checkoutKey).toBe('2027-01-03');
        expect(input).toHaveLength(6);
        expect(collectCheckoutKeys({ events })).toEqual(new Set(['2027-01-03']));
    });

    it('derives it across a month and year boundary', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-12-31',
                    source: OccupancySourceEnum.AIRBNB,
                    externalEventId: 'a'
                })
            ]
        });
        expect(events[0]?.checkoutKey).toBe('2027-01-01');
    });

    it('never derives one for a MANUAL block, whose last day is really blocked', () => {
        const events = buildOccupancyEvents({
            rows: [row({ date: '2026-12-10', source: OccupancySourceEnum.MANUAL })]
        });
        expect(events[0]?.checkoutKey).toBeNull();
        expect(collectCheckoutKeys({ events }).size).toBe(0);
    });

    it('extends the strip to the checkout day and ends it half a cell in', () => {
        const events = buildOccupancyEvents({ rows: gisela });
        const { segments } = layoutWeekBars({ week: lastWeekOfDecember(), events });

        expect(segments).toHaveLength(1);
        const [segment] = segments;
        // Mon 28 .. Sun 3 Jan: the strip reaches the 3rd, the day of the departure.
        expect(segment?.colStart).toBe(0);
        expect(segment?.span).toBe(7);
        expect(segment?.isEnd).toBe(true);
        expect(segment?.endsAtCheckout).toBe(true);
    });

    it('does not half-end a strip that still continues past the week', () => {
        const events = buildOccupancyEvents({ rows: gisela });
        // Week of Mon 21: the booking has not started yet, so nothing is drawn.
        expect(layoutWeekBars({ week: weekOf('2026-12-21'), events }).segments).toHaveLength(0);
        const crossing = buildOccupancyEvents({
            rows: ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'].map((date) =>
                row({ date, source: OccupancySourceEnum.GOOGLE_CALENDAR, externalEventId: 'x' })
            )
        });
        const [segment] = layoutWeekBars({ week: weekOf('2026-12-21'), events: crossing }).segments;

        expect(segment?.colStart).toBe(4);
        expect(segment?.span).toBe(3);
        expect(segment?.isEnd).toBe(false);
        expect(segment?.endsAtCheckout).toBe(false);
    });

    it('shows a checkout that falls on the next row as a one-cell strip there', () => {
        const events = buildOccupancyEvents({
            rows: [
                row({
                    date: '2026-12-27',
                    source: OccupancySourceEnum.GOOGLE_CALENDAR,
                    externalEventId: 'sun'
                })
            ]
        });
        const { segments } = layoutWeekBars({ week: weekOf('2026-12-28'), events });
        expect(segments).toHaveLength(1);
        expect(segments[0]?.colStart).toBe(0);
        expect(segments[0]?.endsAtCheckout).toBe(true);
    });

    it('keeps the departing strip reaching the day another booking arrives (turnover)', () => {
        const leaving = ['2026-12-24', '2026-12-25', '2026-12-26'].map((date) =>
            row({ date, source: OccupancySourceEnum.GOOGLE_CALENDAR, externalEventId: 'out' })
        );
        const arriving = ['2026-12-27', '2026-12-28'].map((date) =>
            row({ date, source: OccupancySourceEnum.AIRBNB, externalEventId: 'in' })
        );
        const events = buildOccupancyEvents({ rows: [...leaving, ...arriving] });
        const { segments } = layoutWeekBars({ week: weekOf('2026-12-21'), events });

        const out = segments.find((s) => s.event.externalEventId === 'out');
        const inn = segments.find((s) => s.event.externalEventId === 'in');
        // Fri 25 is col 4; checkout Sun 27 is col 6.
        expect(out?.colStart).toBe(3);
        expect((out?.colStart ?? 0) + (out?.span ?? 0) - 1).toBe(6);
        expect(out?.endsAtCheckout).toBe(true);
        expect(inn?.colStart).toBe(6);
        // They share a column, so they must not share a lane.
        expect(out?.lane).not.toBe(inn?.lane);
    });
});
