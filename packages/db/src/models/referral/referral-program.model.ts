/**
 * @file referral-program.model.ts
 *
 * Model for the singleton `referral_program` row (HOS-3055, spec §8).
 *
 * Unlike `ExchangeRateConfigModel`, a missing row is NOT filled with defaults:
 * the program values are seed data (owner decision D4) and must never live in
 * code (G7). A missing row reads as `null`, and the caller decides what an
 * unconfigured program means. There is no soft delete: the row is permanent.
 */
import { eq } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    referralPrograms,
    type SelectReferralProgram
} from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The fixed primary key of the singleton row (`ck_referral_program_single_row`). */
export const REFERRAL_PROGRAM_ROW_ID = 1 as const;

/** Model for the singleton referral program configuration. */
export class ReferralProgramModel extends BaseModelImpl<SelectReferralProgram> {
    protected table = referralPrograms;
    public entityName = 'referral_program';

    protected getTableName(): string {
        return 'referralPrograms';
    }

    /**
     * Reads the program row.
     *
     * @param input.tx - Optional transaction client
     * @returns The row, or `null` when the program was never seeded
     */
    async getProgram(input: { readonly tx?: DrizzleClient } = {}): Promise<{
        readonly program: SelectReferralProgram | null;
    }> {
        const rows = await this.getClient(input.tx)
            .select()
            .from(referralPrograms)
            .where(eq(referralPrograms.id, REFERRAL_PROGRAM_ROW_ID))
            .limit(1);
        return { program: rows[0] ?? null };
    }

    /**
     * Inserts the program row unless it already exists. An existing row is
     * never touched, so a value an admin edited survives a re-seed. The values
     * come from the seed fixture, never from code.
     *
     * @param input.values - The program values to insert
     * @param input.tx - Optional transaction client
     * @returns Whether this call inserted the row
     */
    async insertIfMissing(input: {
        readonly values: Pick<
            SelectReferralProgram,
            'rewardMonths' | 'holdDays' | 'annualCapMonths' | 'cookieDays' | 'enabled'
        > & {
            /** HOS-3104: the referee discount code; omitted = none. */
            readonly refereePromoCodeId?: string | null;
        };
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly inserted: boolean }> {
        const rows = await this.getClient(input.tx)
            .insert(referralPrograms)
            .values({ id: REFERRAL_PROGRAM_ROW_ID, ...input.values })
            .onConflictDoNothing({ target: referralPrograms.id })
            .returning({ id: referralPrograms.id });
        return { inserted: rows.length > 0 };
    }
}

/** Shared instance. */
export const referralProgramModel = new ReferralProgramModel();
