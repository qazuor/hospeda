import { describe, expect, it, vi } from 'vitest';
import { referralRefereePromoCodeBaseline } from '../../src/data/required/referral-referee-promo-code.js';
import { seedReferralRefereePromoCode } from '../../src/required/referralRefereePromoCode.seed.js';

/** A transaction stub recording the inserted values; `returned` is what RETURNING yields. */
function fakeTx(returned: readonly unknown[]) {
    const values = vi.fn().mockReturnValue({
        onConflictDoNothing: () => ({ returning: async () => returned })
    });
    return { tx: { insert: () => ({ values }) }, values };
}

describe('seedReferralRefereePromoCode (HOS-3104)', () => {
    it('baseline is an exclusive 50% first-charge system code', () => {
        // Assert
        expect(referralRefereePromoCodeBaseline).toMatchObject({
            code: 'REFERIDO-50',
            effectKind: 'DISCOUNT',
            discountKind: 'PERCENTAGE',
            value: 50,
            durationKind: 'FIRST_CHARGE',
            durationCharges: null,
            allVerticals: true,
            stackable: false,
            usableWithAnotherActive: false,
            systemPurpose: 'REFERRAL_REFEREE'
        });
    });

    it('inserts the baseline row', async () => {
        // Arrange
        const { tx, values } = fakeTx([{ id: referralRefereePromoCodeBaseline.id }]);

        // Act
        const result = await seedReferralRefereePromoCode({ tx: tx as never });

        // Assert
        expect(result).toEqual({ inserted: true });
        expect(values).toHaveBeenCalledWith(referralRefereePromoCodeBaseline);
    });

    it('is idempotent: an existing row yields no insert', async () => {
        // Arrange
        const { tx } = fakeTx([]);

        // Act
        const result = await seedReferralRefereePromoCode({ tx: tx as never });

        // Assert
        expect(result).toEqual({ inserted: false });
    });
});
