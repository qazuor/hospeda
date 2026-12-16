import type { RefereeDiscountOffer } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { formatRefereeDiscount, resolveRefereeDiscountLine } from '@/lib/billing/referee-discount';

const offer = (overrides: Partial<RefereeDiscountOffer> = {}): RefereeDiscountOffer => ({
    discountKind: 'PERCENTAGE',
    value: 20,
    durationKind: 'FIRST_CHARGE',
    durationCharges: null,
    ...overrides
});

describe('HOS-3104 referee discount line', () => {
    it('formats a percentage as it came from the API', () => {
        expect(formatRefereeDiscount({ offer: offer({ value: 35 }), locale: 'es' })).toBe('35%');
    });

    it('formats a fixed amount from centavos', () => {
        const text = formatRefereeDiscount({
            offer: offer({ discountKind: 'FIXED', value: 500000 }),
            locale: 'es'
        });
        expect(text).toContain('5.000');
        expect(text).not.toContain('500000');
    });

    it('uses the first-charge key for FIRST_CHARGE', () => {
        expect(
            resolveRefereeDiscountLine({ offer: offer(), locale: 'es', variant: 'notice' })
        ).toEqual({
            key: 'billing.referee.notice.firstCharge',
            count: null,
            params: { discount: '20%' }
        });
    });

    it('carries the count for N_CHARGES and uses the invited variant', () => {
        expect(
            resolveRefereeDiscountLine({
                offer: offer({ durationKind: 'N_CHARGES', durationCharges: 3 }),
                locale: 'es',
                variant: 'invited'
            })
        ).toEqual({
            key: 'billing.referee.invited.nCharges',
            count: 3,
            params: { discount: '20%', count: 3 }
        });
    });

    it('uses the forever key for FOREVER', () => {
        expect(
            resolveRefereeDiscountLine({
                offer: offer({ durationKind: 'FOREVER' }),
                locale: 'es',
                variant: 'notice'
            }).key
        ).toBe('billing.referee.notice.forever');
    });
});
