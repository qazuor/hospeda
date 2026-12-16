import type { DrizzleClient } from '@repo/db';
import { getDb, ReferralProgramModel } from '@repo/db';
import { referralProgramBaseline } from '../data/required/referral-program.js';

/**
 * Inserts the singleton `referral_program` row with the baseline values
 * (HOS-3055). Idempotent: an existing row, including one an admin edited, is
 * left untouched. Shared by the required seed and data-migration
 * `0221-hos-3055-referral-program`, so both write the same row.
 *
 * @param input.tx - Optional transaction (the data-migration passes its own)
 * @returns Whether the row was inserted by this call
 */
export async function seedReferralProgram(
    input: { readonly tx?: DrizzleClient } = {}
): Promise<{ readonly inserted: boolean }> {
    const model = new ReferralProgramModel();
    return model.insertIfMissing({
        values: referralProgramBaseline,
        tx: input.tx ?? getDb()
    });
}
