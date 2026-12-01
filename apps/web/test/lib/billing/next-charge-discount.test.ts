import { describe, expect, it } from 'vitest';
import { isNextChargeDiscounted } from '../../../src/lib/billing/next-charge-discount';

const base = {
    promo: { endsAt: null },
    plan: { amount: 3500000 },
    nextCharge: { at: '2026-12-01T03:00:00.000Z', amount: 2875000 },
    scheduledChange: null
};

describe('isNextChargeDiscounted — HOS-2694', () => {
    it('is true when a promo lowers the next charge', () => {
        expect(isNextChargeDiscounted({ row: base })).toBe(true);
    });

    it('is false without a promo, even when the next charge is lower', () => {
        expect(isNextChargeDiscounted({ row: { ...base, promo: null } })).toBe(false);
    });

    it('is false when a scheduled change takes effect on the charge instant', () => {
        const row = { ...base, scheduledChange: { effectiveAt: '2026-12-01T03:00:00.000Z' } };
        expect(isNextChargeDiscounted({ row })).toBe(false);
    });

    it('is false when the scheduled change took effect before the charge, on another day', () => {
        const row = { ...base, scheduledChange: { effectiveAt: '2026-11-20T03:00:00.000Z' } };
        expect(isNextChargeDiscounted({ row })).toBe(false);
    });

    it('is true when the scheduled change only takes effect after the charge', () => {
        const row = { ...base, scheduledChange: { effectiveAt: '2027-02-01T03:00:00.000Z' } };
        expect(isNextChargeDiscounted({ row })).toBe(true);
    });

    it('is false when the next charge equals the list price', () => {
        const row = { ...base, nextCharge: { ...base.nextCharge, amount: 3500000 } };
        expect(isNextChargeDiscounted({ row })).toBe(false);
    });

    it('is false when there is no next charge', () => {
        expect(isNextChargeDiscounted({ row: { ...base, nextCharge: null } })).toBe(false);
    });
});
