import { type DrizzleClient, getDb, promoCodes } from '@repo/db';
import { referralRefereePromoCodeBaseline } from '../data/required/referral-referee-promo-code.js';

/**
 * Inserts the referral program's referee discount code (HOS-3104) unless a row
 * with its id already exists. An existing row is never touched. Shared by the
 * required seed and data-migration `0223-hos-3104-referee-promo-code`.
 *
 * @param input.tx - Optional transaction (the data-migration passes its own)
 * @returns Whether this call inserted the code
 */
export async function seedReferralRefereePromoCode(
    input: { readonly tx?: DrizzleClient } = {}
): Promise<{ readonly inserted: boolean }> {
    const rows = await (input.tx ?? getDb())
        .insert(promoCodes)
        .values({ ...referralRefereePromoCodeBaseline, verticals: null })
        .onConflictDoNothing({ target: promoCodes.id })
        .returning({ id: promoCodes.id });
    return { inserted: rows.length > 0 };
}
