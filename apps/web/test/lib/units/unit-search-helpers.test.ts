/**
 * HOS-55 (US-9): the dates of the finder in words, and the read of what is free.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../../src/lib/api/client';
import { readFreeUnitCounts } from '../../../src/lib/units/unit-availability-api';
import { describeStay } from '../../../src/lib/units/unit-finder-text';

vi.mock('../../../src/lib/api/client', () => ({ apiClient: { get: vi.fn() } }));
const get = vi.mocked(apiClient.get);

describe('describeStay', () => {
    const now = new Date('2027-01-01T12:00:00Z');
    const stay = { checkIn: '2027-01-10', checkOut: '2027-01-14' };

    it.each([
        ['es', stay, '10 al 14 de enero'],
        ['en', stay, 'January 10 to 14'],
        ['pt', stay, '10 a 14 de janeiro'],
        ['es', { checkIn: '2027-01-30', checkOut: '2027-02-02' }, '30 de enero al 2 de febrero'],
        [
            'es',
            { checkIn: '2027-12-30', checkOut: '2028-01-02' },
            '30 de diciembre de 2027 al 2 de enero de 2028'
        ],
        [
            'en',
            { checkIn: '2028-01-10', checkOut: '2028-01-14' },
            'January 10, 2028 to January 14, 2028'
        ]
    ] as const)('in %s says %j', (locale, value, text) => {
        expect(describeStay({ stay: value, locale, now })).toBe(text);
    });
});

describe('readFreeUnitCounts', () => {
    const read = () =>
        readFreeUnitCounts({
            accommodationId: 'a1',
            stay: { checkIn: '2027-01-10', checkOut: '2027-01-14' }
        });
    beforeEach(() => get.mockReset());

    it('asks the public route and reads the counts', async () => {
        get.mockResolvedValue({ ok: true, data: { groups: [{ id: 'g1', freeCount: 2 }] } });

        expect(await read()).toEqual(new Map([['g1', 2]]));
        expect(get).toHaveBeenCalledWith({
            path: '/api/v1/public/accommodations/a1/unit-availability',
            params: { checkIn: '2027-01-10', checkOut: '2027-01-14' }
        });
    });

    it('never takes a failure or a strange answer for "nothing free"', async () => {
        get.mockResolvedValue({ ok: false, error: { status: 500, message: 'x' } });
        expect(await read()).toBeNull();
        get.mockResolvedValue({ ok: true, data: { groups: [{ id: 'g1', freeCount: -1 }] } });
        expect(await read()).toBeNull();
    });
});
