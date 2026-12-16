import { z } from 'zod';

/**
 * HOS-3104: the discount the referral program gives an attributed referee on
 * the first payment of a monthly plan, as read from the system promo code the
 * program points at (`referral_program.referee_promo_code_id`). The values are
 * DB rows (G7); nothing here carries a percentage.
 */
export const RefereeDiscountOfferSchema = z.strictObject({
    /** `PERCENTAGE` (value 1-100) or `FIXED` (value in centavos). */
    discountKind: z.enum(['PERCENTAGE', 'FIXED']),
    value: z.number().int().positive(),
    /** How many charges the discount lasts; the program code is one charge. */
    durationKind: z.enum(['FIRST_CHARGE', 'N_CHARGES', 'FOREVER']),
    durationCharges: z.number().int().positive().nullable()
});
export type RefereeDiscountOffer = z.infer<typeof RefereeDiscountOfferSchema>;

/**
 * Public read for the referral landing and the signup page (no session):
 * `offer` is null when the program is off or points at no live code.
 */
export const PublicRefereeOfferResponseSchema = z.strictObject({
    offer: RefereeDiscountOfferSchema.nullable()
});
export type PublicRefereeOfferResponse = z.infer<typeof PublicRefereeOfferResponseSchema>;

/**
 * Protected read for the plans and checkout island: whether the signed-in user
 * would get the referee discount on a monthly plan bought now.
 */
export const MyRefereeDiscountResponseSchema = z.strictObject({
    eligible: z.boolean(),
    offer: RefereeDiscountOfferSchema.nullable()
});
export type MyRefereeDiscountResponse = z.infer<typeof MyRefereeDiscountResponseSchema>;
