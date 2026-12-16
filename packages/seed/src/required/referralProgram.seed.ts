import type { DrizzleClient } from '@repo/db';
import { getDb, ReferralProgramModel } from '@repo/db';
import { referralProgramBaseline } from '../data/required/referral-program.js';

/**
 * Inserts the singleton `referral_program` row with the baseline values
 * (HOS-3055). Idempotent: an existing row, including one an admin edited, is
 * left untouched. Shared by the required seed and data-migration
 * `0222-hos-3055-referral-program`, so both write the same row.
 *
 * Data-migration `0222` predates HOS-3104 and runs BEFORE `0224` creates the
 * referee discount code, so it passes `withRefereePromoCode: false`: writing
 * the pointer there violates the FK on any DB that replays the ledger in order
 * (a fresh replay, and every live env the epic reaches). `0224` sets the
 * pointer afterwards, so both paths end with the same row.
 *
 * @param input.tx - Optional transaction (the data-migration passes its own)
 * @param input.withRefereePromoCode - Write the referee code pointer (default true)
 * @returns Whether the row was inserted by this call
 */
export async function seedReferralProgram(
    input: { readonly tx?: DrizzleClient; readonly withRefereePromoCode?: boolean } = {}
): Promise<{ readonly inserted: boolean }> {
    const model = new ReferralProgramModel();
    const values =
        input.withRefereePromoCode === false
            ? { ...referralProgramBaseline, refereePromoCodeId: null }
            : referralProgramBaseline;
    return model.insertIfMissing({
        values,
        tx: input.tx ?? getDb()
    });
}
