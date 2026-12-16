/**
 * @fileoverview
 * Data migration: 0221-hos-3055-referral-program
 *
 * Inserts the singleton `referral_program` row on live environments with the
 * owner's D4 values (HOS-3054), read from the same baseline fixture the
 * required seed uses (`src/data/required/referral-program.ts`), so a fresh DB
 * and a migrated DB end identical (dual-write rule, HOS-25). An existing row is
 * never touched.
 *
 * The row references no user. The reward engine (HOS-3060) signs courtesy
 * grants with the existing `SYSTEM_USER_ID` and asserts it where it uses it.
 */
import { seedReferralProgram } from '../required/referralProgram.seed.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0221-hos-3055-referral-program',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Insert the program row if missing. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    // HOS-3104: no referee code pointer here; the code does not exist until
    // 0223, which sets the pointer itself (FK, replay order).
    const { inserted } = await seedReferralProgram({ tx: db, withRefereePromoCode: false });
    return {
        summary: inserted
            ? 'Inserted the referral_program row with the baseline values'
            : 'referral_program row already exists; left untouched'
    };
}
