import { describe, expect, it, vi } from 'vitest';
import { referralProgramBaseline } from '../../src/data/required/referral-program.js';
import { referralRefereePromoCodeBaseline } from '../../src/data/required/referral-referee-promo-code.js';
import { seedReferralProgram } from '../../src/required/referralProgram.seed.js';

/** A transaction stub recording the inserted values; `returned` is what RETURNING yields. */
function fakeTx(returned: readonly unknown[]) {
    const values = vi.fn().mockReturnValue({
        onConflictDoNothing: () => ({ returning: async () => returned })
    });
    return { tx: { insert: () => ({ values }) }, values };
}

describe('seedReferralProgram (HOS-3055)', () => {
    it('baseline carries the owner D4 values', () => {
        // Assert
        expect(referralProgramBaseline).toEqual({
            rewardMonths: 1,
            holdDays: 30,
            annualCapMonths: 6,
            cookieDays: 30,
            enabled: true,
            // HOS-3104: the program points at the seeded referee discount code.
            refereePromoCodeId: referralRefereePromoCodeBaseline.id
        });
    });

    it('inserts the baseline on the singleton id', async () => {
        // Arrange
        const { tx, values } = fakeTx([{ id: 1 }]);

        // Act
        const result = await seedReferralProgram({ tx: tx as never });

        // Assert
        expect(result).toEqual({ inserted: true });
        expect(values).toHaveBeenCalledWith({ id: 1, ...referralProgramBaseline });
    });

    it('is idempotent: an existing row yields no insert', async () => {
        // Arrange
        const { tx } = fakeTx([]);

        // Act
        const result = await seedReferralProgram({ tx: tx as never });

        // Assert
        expect(result).toEqual({ inserted: false });
    });

    it('omits the referee code pointer when asked (data-migration 0227, HOS-3104)', async () => {
        // Arrange
        const { tx, values } = fakeTx([{ id: 1 }]);

        // Act
        await seedReferralProgram({ tx: tx as never, withRefereePromoCode: false });

        // Assert
        expect(values).toHaveBeenCalledWith({
            id: 1,
            ...referralProgramBaseline,
            refereePromoCodeId: null
        });
    });
});
