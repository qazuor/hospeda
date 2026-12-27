/**
 * @file occupancy-range-fetch.test.ts
 * @description Unit tests for the grid fetch with edge continuation (HOS-3023).
 */

import type { AccommodationOccupancy } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { getMonthGridRange, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import {
    fetchOccupancyWithContinuation,
    type ListOccupancyRange,
    MAX_CONTINUATION_STEPS
} from '@/lib/calendar/occupancy-range-fetch';

function row(date: string): AccommodationOccupancy {
    return {
        id: `occ-${date}`,
        accommodationId: 'acc',
        unitId: null,
        date,
        isBlocked: true,
        source: OccupancySourceEnum.MANUAL,
        externalEventId: null,
        eventTitle: null,
        note: 'stay'
    } as AccommodationOccupancy;
}

/** A fake API holding `dates` and honouring the half-open `[from, to)` contract. */
function fakeApi(dates: readonly string[]) {
    const list = vi.fn<ListOccupancyRange>(async ({ from, to }) => ({
        ok: true,
        rows: dates.filter((d) => d >= from && d < to).map(row)
    }));
    return list;
}

function range(start: string, end: string): string[] {
    const out: string[] = [];
    const cursor = new Date(`${start}T12:00:00`);
    const stop = new Date(`${end}T12:00:00`);
    while (cursor <= stop) {
        out.push(toDateKey({ date: cursor }));
        cursor.setDate(cursor.getDate() + 1);
    }
    return out;
}

const DECEMBER = getMonthGridRange({ month: new Date(2026, 11, 1) });

describe('fetchOccupancyWithContinuation', () => {
    it('requests [first, last + 1) as the first call (to is exclusive)', async () => {
        const list = fakeApi([]);
        await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        // December 2026 grid ends on Sunday 2027-01-03.
        expect(list).toHaveBeenCalledTimes(1);
        expect(list).toHaveBeenCalledWith({ from: '2026-12-01', to: '2027-01-04' });
    });

    it('makes no extra call when no stay touches the grid edges', async () => {
        const list = fakeApi(['2026-12-10', '2026-12-11']);
        const rows = await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        expect(list).toHaveBeenCalledTimes(1);
        expect(rows?.map((r) => r.date)).toEqual(['2026-12-10', '2026-12-11']);
    });

    it('follows a stay (28/12 to 10/01) past the last grid cell so its end is real', async () => {
        const stay = range('2026-12-28', '2027-01-10');
        const list = fakeApi(stay);
        const rows = await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        expect(list).toHaveBeenCalledTimes(2);
        expect(rows?.map((r) => r.date).sort()).toEqual(stay);
    });

    it('follows a stay that began before the first grid cell', async () => {
        const stay = range('2026-11-25', '2026-12-04');
        const list = fakeApi(stay);
        const rows = await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        expect(rows?.map((r) => r.date).sort()).toEqual(stay);
    });

    it('caps the BACKWARD continuation when the backward edge stays occupied', async () => {
        // Every chunk returns its own first day, which is the next backward edge;
        // the forward edge (last grid day) is never occupied.
        const list = vi.fn<ListOccupancyRange>(async ({ from }) => ({
            ok: true,
            rows: [row(from)]
        }));
        await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        expect(list).toHaveBeenCalledTimes(1 + MAX_CONTINUATION_STEPS);
    });

    it('caps the FORWARD continuation when the forward edge stays occupied', async () => {
        // Every day from 2026-12-02 on is occupied: the first grid day is free
        // (no backward chain) while each chunk ends on an occupied day.
        const list = vi.fn<ListOccupancyRange>(async ({ from, to }) => ({
            ok: true,
            rows: range(from, toDateKey({ date: new Date(`${to}T12:00:00`) }))
                .filter((d) => d >= from && d < to && d >= '2026-12-02')
                .map(row)
        }));
        await fetchOccupancyWithContinuation({ ...DECEMBER, list });
        expect(list).toHaveBeenCalledTimes(1 + MAX_CONTINUATION_STEPS);
    });

    it('stops chaining requests once cancelled (fast month navigation)', async () => {
        let cancelled = false;
        const list = vi.fn<ListOccupancyRange>(async ({ from }) => {
            cancelled = true;
            return { ok: true, rows: [row(from), row('2027-01-03')] };
        });
        const rows = await fetchOccupancyWithContinuation({
            ...DECEMBER,
            list,
            isCancelled: () => cancelled
        });
        expect(rows).toBeNull();
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('does not even start when already cancelled', async () => {
        const list = fakeApi([]);
        const rows = await fetchOccupancyWithContinuation({
            ...DECEMBER,
            list,
            isCancelled: () => true
        });
        expect(rows).toBeNull();
        expect(list).not.toHaveBeenCalled();
    });

    it('returns null when any call fails', async () => {
        const list = vi
            .fn<ListOccupancyRange>()
            .mockResolvedValueOnce({ ok: true, rows: [row('2027-01-03')] })
            .mockResolvedValueOnce({ ok: false });
        expect(await fetchOccupancyWithContinuation({ ...DECEMBER, list })).toBeNull();
    });
});
