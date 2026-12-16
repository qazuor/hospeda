/**
 * @fileoverview
 * Data migration: 0223-hos-3104-referee-promo-code
 *
 * HOS-3104: inserts the referral program's referee discount code (a system
 * promo code, 50% of the first charge) and points the singleton
 * `referral_program` row at it, from the same baseline fixtures the required
 * seed uses, so a fresh DB and a migrated DB end identical (dual-write, HOS-25).
 *
 * The pointer is written only while it is still NULL: a value an admin set is
 * never overwritten. Needs structural migration 0301 (`promo_code.system_purpose`,
 * `referral_program.referee_promo_code_id`).
 */
import { and, eq, isNull, referralPrograms } from '@repo/db';
import { referralRefereePromoCodeBaseline } from '../data/required/referral-referee-promo-code.js';
import { seedReferralRefereePromoCode } from '../required/referralRefereePromoCode.seed.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0223-hos-3104-referee-promo-code',
    group: 'required',
    destructive: false,
    requiresColumns: [
        { table: 'promo_code', column: 'system_purpose' },
        { table: 'referral_program', column: 'referee_promo_code_id' }
    ]
} as const satisfies SeedMigrationModule['meta'];

/** Insert the code if missing and point the program at it if unset. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const { inserted } = await seedReferralRefereePromoCode({ tx: db });
    const pointed = await db
        .update(referralPrograms)
        .set({ refereePromoCodeId: referralRefereePromoCodeBaseline.id })
        .where(and(eq(referralPrograms.id, 1), isNull(referralPrograms.refereePromoCodeId)))
        .returning({ id: referralPrograms.id });
    return {
        summary: `${inserted ? 'Inserted' : 'Kept'} the referee discount code; ${
            pointed.length > 0 ? 'pointed' : 'left'
        } the referral program pointer${pointed.length > 0 ? ' at it' : ' as it was'}.`,
        counts: { codeInserted: inserted ? 1 : 0, programPointed: pointed.length }
    };
}
