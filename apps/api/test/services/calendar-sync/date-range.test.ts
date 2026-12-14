/**
 * @file date-range.test.ts
 * @description Regression guard (HOS-3038): the sync stores NIGHTS, so a synced
 * booking's checkout day never gets an occupancy row and stays free for
 * availability. The web calendar derives the «Salida» day for display only;
 * this pins that the stored set did not change.
 */

import { describe, expect, it } from 'vitest';
import { enumerateHalfOpenDates } from '../../../src/services/calendar-sync/date-range';

describe('enumerateHalfOpenDates (checkout day stays free)', () => {
    it('stores 28/12 through 02/01 and leaves the 03/01 checkout day without a row', () => {
        const dates = enumerateHalfOpenDates('2026-12-28', '2027-01-03');

        expect(dates).toEqual([
            '2026-12-28',
            '2026-12-29',
            '2026-12-30',
            '2026-12-31',
            '2027-01-01',
            '2027-01-02'
        ]);
        expect(dates).not.toContain('2027-01-03');
    });

    it('lets a same-day turnover keep the checkout day free for the arriving guest', () => {
        const leaving = enumerateHalfOpenDates('2026-12-24', '2026-12-27');
        const arriving = enumerateHalfOpenDates('2026-12-27', '2026-12-30');

        expect(leaving).not.toContain('2026-12-27');
        expect(arriving[0]).toBe('2026-12-27');
        expect(leaving.filter((d) => arriving.includes(d))).toEqual([]);
    });
});
