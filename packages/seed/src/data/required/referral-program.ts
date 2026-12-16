import { type ReferralProgramValues, ReferralProgramValuesSchema } from '@repo/schemas';
import { referralRefereePromoCodeBaseline } from './referral-referee-promo-code.js';

/**
 * Baseline values of the customer referral program (HOS-3054 owner decision D4,
 * HOS-3055). This fixture is the ONLY place the values are written down: the
 * app reads them from `referral_program`, never from a constant (G7). Data
 * migration `0221-hos-3055-referral-program` inserts the same row on live
 * environments (dual-write rule, HOS-25).
 */
export const referralProgramBaseline: ReferralProgramValues = ReferralProgramValuesSchema.parse({
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true,
    // HOS-3104: the referee's first-payment discount (seeded before this row).
    refereePromoCodeId: referralRefereePromoCodeBaseline.id
});
