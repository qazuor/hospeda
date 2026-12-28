import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    listOccupancyNights,
    UnitOccupancyBatchHttpBodySchema
} from '../../../src/entities/accommodation-unit/index.js';

const uuid = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const uuids = (count: number) => Array.from({ length: count }, (_, n) => uuid(n));
const body = { unitIds: [uuid(1)], from: '2027-01-10', to: '2027-01-12', action: 'block' };
const messagesOf = (change: object) =>
    UnitOccupancyBatchHttpBodySchema.safeParse({ ...body, ...change }).error?.issues.map(
        ({ message }) => message
    );

describe('UnitOccupancyBatchHttpBodySchema', () => {
    it.each([
        ['one night', { to: '2027-01-11' }],
        ['366 nights', { from: '2028-01-01', to: '2029-01-01' }],
        ['300 units', { unitIds: uuids(300) }],
        ['exactly 20,000 rows', { unitIds: uuids(100), from: '2027-01-01', to: '2027-07-20' }],
        ['a note of 500', { note: 'x'.repeat(500) }],
        ['no note', { note: null }],
        ['free', { action: 'free' }]
    ])('accepts %s', (_case, change) => {
        expect(messagesOf(change)).toBeUndefined();
    });

    it.each([
        [{ to: '2027-01-10' }, 'accommodationUnitOccupancy.range.checkOutAfterCheckIn'],
        [{ to: '2027-01-09' }, 'accommodationUnitOccupancy.range.checkOutAfterCheckIn'],
        [{ from: '2028-01-01', to: '2029-01-02' }, 'accommodationUnitOccupancy.range.tooLong'],
        [
            { unitIds: uuids(100), from: '2027-01-01', to: '2027-07-21' },
            'accommodationUnitOccupancy.range.tooManyRows'
        ],
        [{ unitIds: [] }, 'accommodationUnitOccupancy.unitIds.min'],
        [{ unitIds: uuids(301) }, 'accommodationUnitOccupancy.unitIds.max'],
        [{ unitIds: [uuid(1), uuid(1)] }, 'accommodationUnitOccupancy.unitIds.repeated'],
        [{ unitIds: ['Coral'] }, 'accommodationUnitOccupancy.unitIds.invalid'],
        [{ action: 'toggle' }, 'accommodationUnitOccupancy.action.invalid'],
        [{ note: 'x'.repeat(501) }, 'accommodationOccupancy.note.max'],
        [{ from: '2027-02-30', to: '2027-03-05' }, 'accommodationOccupancy.date.invalid']
    ])('refuses case %# with its own key', (change, key) => {
        expect(messagesOf(change)).toEqual([`zodError.${key}`]);
    });

    it('a unit written in upper and lower case is a repetition', () => {
        const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

        expect(messagesOf({ unitIds: [id, id.toUpperCase()] })).toEqual([
            'zodError.accommodationUnitOccupancy.unitIds.repeated'
        ]);
    });

    it('refuses a field it does not know', () => {
        expect(messagesOf({ source: 'AIRBNB' })).toHaveLength(1);
    });
});

describe('listOccupancyNights', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('leaves the check-out night out (AC-6.10)', () => {
        expect(listOccupancyNights({ from: '2027-01-10', to: '2027-01-12' })).toEqual([
            '2027-01-10',
            '2027-01-11'
        ]);
        expect(listOccupancyNights({ from: '2027-01-10', to: '2027-01-10' })).toEqual([]);
    });

    it.each([
        'America/Argentina/Buenos_Aires',
        'Pacific/Kiritimati',
        'America/New_York'
    ])('gives the same nights in %s, across a leap day and a clock change', (tz) => {
        vi.stubEnv('TZ', tz);

        expect(listOccupancyNights({ from: '2028-02-28', to: '2028-03-01' })).toEqual([
            '2028-02-28',
            '2028-02-29'
        ]);
        const march = listOccupancyNights({ from: '2028-03-01', to: '2028-04-01' });
        expect(march).toHaveLength(31);
        expect(march[30]).toBe('2028-03-31');
    });
});
