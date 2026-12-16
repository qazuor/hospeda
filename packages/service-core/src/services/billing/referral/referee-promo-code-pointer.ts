import { type DrizzleClient, eq, promoCodes } from '@repo/db';
import { REFEREE_PROMO_SYSTEM_PURPOSE } from './referee-discount.service.js';

/**
 * HOS-3104: whether `referral_program.referee_promo_code_id` may point at a code.
 * The target must be a `DISCOUNT` reserved for `REFERRAL_REFEREE` (created in
 * the promo admin with that system purpose) and not closed. `null` (no referee
 * discount) is always allowed.
 *
 * @param input.tx - The program update transaction
 * @param input.promoCodeId - The code the admin points at, or null
 * @returns Whether the pointer is acceptable
 */
export async function isValidRefereePromoCode(input: {
    readonly tx: DrizzleClient;
    readonly promoCodeId: string | null;
}): Promise<boolean> {
    if (input.promoCodeId === null) return true;
    const [promo] = await input.tx
        .select({
            systemPurpose: promoCodes.systemPurpose,
            effectKind: promoCodes.effectKind,
            closedAt: promoCodes.closedAt
        })
        .from(promoCodes)
        .where(eq(promoCodes.id, input.promoCodeId))
        .limit(1);
    return (
        promo !== undefined &&
        promo.systemPurpose === REFEREE_PROMO_SYSTEM_PURPOSE &&
        promo.effectKind === 'DISCOUNT' &&
        promo.closedAt === null
    );
}
