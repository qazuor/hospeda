import type { InsertPromoCode } from '@repo/db';

/**
 * The referee discount of the customer referral program (HOS-3104, owner
 * decision 16/12): a system promo code worth 50% of the FIRST charge, applied on
 * its own to an attributed referee who buys a monthly plan. This fixture is the
 * ONLY place the value is written down (G7): the app reads it from `promo_code`
 * through `referral_program.referee_promo_code_id`.
 *
 * - `systemPurpose: 'REFERRAL_REFEREE'`: nobody can redeem it by typing it.
 * - `stackable: false` and `usableWithAnotherActive: false`: exclusive. A code the
 *   referee types at the same checkout is refused `PROMO_NOT_COMBINABLE` by the
 *   existing combination rule.
 * - The id is deterministic so the baseline and data-migration
 *   `0229-hos-3104-referee-promo-code` write the same row (dual-write, HOS-25).
 *
 * To change the discount, create another `REFERRAL_REFEREE` code in the promo
 * admin and point the program at it. Never edit this row: its value prices the
 * redemptions already in force.
 */
export const referralRefereePromoCodeBaseline = {
    id: '3104a000-0000-4000-8000-000000000050',
    code: 'REFERIDO-50',
    effectKind: 'DISCOUNT',
    discountKind: 'PERCENTAGE',
    value: 50,
    durationKind: 'FIRST_CHARGE',
    durationCharges: null,
    allVerticals: true,
    verticals: null,
    totalQuota: null,
    validFrom: new Date('2026-12-16T00:00:00.000Z'),
    validUntil: null,
    stackable: false,
    usableWithAnotherActive: false,
    systemPurpose: 'REFERRAL_REFEREE'
} as const satisfies InsertPromoCode;
