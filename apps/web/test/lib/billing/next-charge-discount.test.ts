import { describe, expect, it } from 'vitest';
import { resolveNextChargeDiscount } from '../../../src/lib/billing/next-charge-discount';

const base = {
    promo: { endsAt: '2027-03-01T03:00:00.000Z' },
    plan: { amount: 3500000 },
    nextCharge: { at: '2026-12-01T03:00:00.000Z', amount: 2875000 },
    scheduledChange: null
};

describe('resolveNextChargeDiscount — HOS-2694', () => {
    it('reports the discount and its end when a promo lowers the next charge', () => {
        // Arrange / Act
        const result = resolveNextChargeDiscount({ row: base });
        // Assert
        expect(result).toEqual({ endsAt: '2027-03-01T03:00:00.000Z' });
    });

    it('reports a discount with no end date when the promo has none', () => {
        const result = resolveNextChargeDiscount({ row: { ...base, promo: { endsAt: null } } });
        expect(result).toEqual({ endsAt: null });
    });

    it('returns null without a promo, even when the next charge is lower', () => {
        expect(resolveNextChargeDiscount({ row: { ...base, promo: null } })).toBeNull();
    });

    it('returns null when a scheduled change takes effect on the next charge date', () => {
        const row = { ...base, scheduledChange: { effectiveAt: '2026-12-01T03:00:00.000Z' } };
        expect(resolveNextChargeDiscount({ row })).toBeNull();
    });

    it('still reports the discount when the scheduled change is on another date', () => {
        const row = { ...base, scheduledChange: { effectiveAt: '2027-02-01T03:00:00.000Z' } };
        expect(resolveNextChargeDiscount({ row })).toEqual({ endsAt: base.promo.endsAt });
    });

    it('returns null when the next charge equals the list price', () => {
        const row = { ...base, nextCharge: { ...base.nextCharge, amount: 3500000 } };
        expect(resolveNextChargeDiscount({ row })).toBeNull();
    });

    it('returns null when there is no next charge', () => {
        expect(resolveNextChargeDiscount({ row: { ...base, nextCharge: null } })).toBeNull();
    });
});
