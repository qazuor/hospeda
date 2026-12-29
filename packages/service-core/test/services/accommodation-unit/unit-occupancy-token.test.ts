/** What the owner confirms before deleting something with future bookings (HOS-4475). */
import type { UnitOccupiedDay } from '@repo/db';
import { OccupancySourceEnum, UnitFutureOccupancyDetailsSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildUnitOccupancyToken,
    describeFutureOccupancy
} from '../../../src/services/accommodation-unit/unit-occupancy-token';

const CORAL = '11111111-1111-4111-8111-111111111111';
const CEIBO = '22222222-2222-4222-8222-222222222222';
const GROUP = '33333333-3333-4333-8333-333333333333';
const { AIRBNB, MANUAL } = OccupancySourceEnum;

const day = (date: string, source = AIRBNB, unitId = CORAL): UnitOccupiedDay => ({
    unitId,
    date,
    source
});
const DAYS = [day('2030-01-10'), day('2030-01-11'), day('2030-01-10', MANUAL, CEIBO)];
const token = (days: readonly UnitOccupiedDay[], deletedId = GROUP) =>
    buildUnitOccupancyToken({ deletedId, days });
const describeDays = (days: readonly UnitOccupiedDay[]) =>
    describeFutureOccupancy({
        deletedId: GROUP,
        days,
        unitNames: new Map([
            [CORAL, 'Coral'],
            [CEIBO, 'Ceibo']
        ])
    });

describe('buildUnitOccupancyToken', () => {
    it('is the same in any order, and does not reorder what it receives', () => {
        const reversed = [...DAYS].reverse();
        const before = structuredClone(reversed);

        expect(token(reversed)).toBe(token(DAYS));
        expect(reversed).toEqual(before);
        expect(token(DAYS)).toMatch(/^[0-9a-f]{64}$/);
    });

    it.each([
        ['one more day', [...DAYS, day('2030-01-12')]],
        ['one day less', DAYS.slice(1)],
        ['another source', [day('2030-01-10', MANUAL), ...DAYS.slice(1)]],
        ['another unit', [day('2030-01-10', AIRBNB, CEIBO), ...DAYS.slice(1)]],
        ['another date', [day('2030-01-09'), ...DAYS.slice(1)]],
        ['a second source on a day', [...DAYS, day('2030-01-10', MANUAL)]]
    ])('changes with %s', (_name, days) => {
        expect(token(days)).not.toBe(token(DAYS));
    });

    it('is of no use to delete another thing, with the same days', () => {
        const days = [day('2030-01-10')];
        expect(token(days, CORAL)).not.toBe(token(days, GROUP));
    });
});

describe('describeFutureOccupancy', () => {
    it('joins consecutive nights of a unit and a source, over a change of month and year', () => {
        const { ranges, total } = describeDays([
            day('2030-01-01'),
            day('2029-12-31'),
            day('2030-01-03')
        ]);

        const base = { unitId: CORAL, name: 'Coral', source: AIRBNB };
        expect(ranges).toEqual([
            { ...base, from: '2029-12-31', to: '2030-01-02' },
            { ...base, from: '2030-01-03', to: '2030-01-04' }
        ]);
        expect(total).toBe(2);
    });

    it('never joins two units nor two sources', () => {
        const { ranges } = describeDays([
            day('2030-01-10'),
            day('2030-01-11', MANUAL),
            day('2030-01-12', AIRBNB, CEIBO)
        ]);

        expect(ranges.map(({ name, source, from }) => [name, source, from])).toEqual([
            ['Coral', AIRBNB, '2030-01-10'],
            ['Coral', MANUAL, '2030-01-11'],
            ['Ceibo', AIRBNB, '2030-01-12']
        ]);
    });

    it('lists the first 20 by date and counts them all', () => {
        const days = Array.from({ length: 21 }, (_, index) =>
            day(new Date(Date.UTC(2030, 0, 1 + index * 2)).toISOString().slice(0, 10))
        );

        const details = describeDays([...days].reverse());

        expect(details.ranges.map(({ from }) => from)).toEqual(
            days.slice(0, 20).map(({ date }) => date)
        );
        expect(details.total).toBe(21);
        expect(details.occupancyToken).toBe(token(days));
        expect(UnitFutureOccupancyDetailsSchema.parse(details)).toEqual(details);
    });
});
