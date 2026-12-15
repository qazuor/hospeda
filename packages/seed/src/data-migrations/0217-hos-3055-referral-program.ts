/**
 * @fileoverview
 * Data migration: 0217-hos-3055-referral-program
 *
 * Inserts the singleton `referral_program` row on live environments with the
 * owner's D4 values (HOS-3054), read from the same baseline fixture the
 * required seed uses (`src/data/required/referral-program.ts`), so a fresh DB
 * and a migrated DB end identical (dual-write rule, HOS-25). An existing row is
 * never touched.
 *
 * The reward engine (HOS-3060) signs courtesy grants with the reserved system
 * user (`SYSTEM_USER_ID`, SPEC-086), which every environment already has. This
 * migration checks it is there instead of creating it: a missing system user
 * means a broken required baseline, and failing loudly here beats a foreign-key
 * error on the first automatic reward.
 */
import { SYSTEM_USER_ID, users } from '@repo/db';
import { eq } from 'drizzle-orm';
import { seedReferralProgram } from '../required/referralProgram.seed.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0217-hos-3055-referral-program',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Verify the system user, then insert the program row if missing. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const systemUser = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, SYSTEM_USER_ID))
        .limit(1);
    if (systemUser.length === 0) {
        throw new Error(
            `0217-hos-3055-referral-program: system user ${SYSTEM_USER_ID} is missing; run the required seed first`
        );
    }
    const { inserted } = await seedReferralProgram({ tx: db });
    return {
        summary: inserted
            ? 'Inserted the referral_program row with the baseline values'
            : 'referral_program row already exists; left untouched'
    };
}
