import { describe, expect, it } from 'vitest';
import { fitForPlan } from '../src/fit-for-plan';

/** What the catalog stores for "no limit". */
const UNLIMITED = 2_147_483_647;
const usage = (loaded: Partial<Parameters<typeof fitForPlan>[0]['usage']>) => ({
    singles: 0,
    complexUnits: 0,
    hotelRooms: 0,
    ...loaded
});

describe('fitForPlan', () => {
    it('fits below the cap', () => {
        const result = fitForPlan({
            usage: usage({ complexUnits: 6 }),
            planLimits: { complexUnits: 8 }
        });

        expect(result.fit).toBe('FITS');
        expect(result.stays.complexUnits).toBe(6);
        expect(result.stored.complexUnits).toBe(0);
    });

    it('fits exactly at the cap, and one more does not', () => {
        const planLimits = { complexUnits: 8 };

        expect(fitForPlan({ usage: usage({ complexUnits: 8 }), planLimits }).fit).toBe('FITS');
        const over = fitForPlan({ usage: usage({ complexUnits: 9 }), planLimits });
        expect(over.fit).toBe('UNITS_WILL_BE_STORED');
        expect(over.stored.complexUnits).toBe(1);
    });

    it('says how many stay and how many are stored', () => {
        const result = fitForPlan({
            usage: usage({ complexUnits: 6 }),
            planLimits: { complexUnits: 2 }
        });

        expect(result).toEqual({
            fit: 'UNITS_WILL_BE_STORED',
            stays: { singles: 0, complexUnits: 2, hotelRooms: 0 },
            stored: { singles: 0, complexUnits: 4, hotelRooms: 0 }
        });
    });

    it.each([
        ['absent', {}],
        ['zero', { complexUnits: 0 }]
    ])('does not cover the family with the cap %s', (_case, planLimits) => {
        const result = fitForPlan({ usage: usage({ complexUnits: 6 }), planLimits });

        expect(result.fit).toBe('FAMILY_NOT_COVERED');
        expect(result.stays.complexUnits).toBe(0);
        expect(result.stored.complexUnits).toBe(6);
    });

    it('fits any number without a limit', () => {
        const result = fitForPlan({
            usage: usage({ hotelRooms: 500 }),
            planLimits: { hotelRooms: UNLIMITED }
        });

        expect(result.fit).toBe('FITS');
    });

    it('ignores the caps of what the owner does not have', () => {
        expect(fitForPlan({ usage: usage({ singles: 1 }), planLimits: { singles: 1 } }).fit).toBe(
            'FITS'
        );
        expect(fitForPlan({ usage: usage({}), planLimits: {} }).fit).toBe('FITS');
    });

    it('counts a complex and a hotel of the same account apart, and the worst one decides', () => {
        const both = usage({ complexUnits: 6, hotelRooms: 12 });

        const stored = fitForPlan({
            usage: both,
            planLimits: { complexUnits: 8, hotelRooms: 8 }
        });
        expect(stored.fit).toBe('UNITS_WILL_BE_STORED');
        expect(stored.stored).toEqual({ singles: 0, complexUnits: 0, hotelRooms: 4 });

        const notCovered = fitForPlan({ usage: both, planLimits: { complexUnits: 2 } });
        expect(notCovered.fit).toBe('FAMILY_NOT_COVERED');
        expect(notCovered.stays.complexUnits).toBe(2);
    });
});
