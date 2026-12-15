/**
 * @file referral-code.model.ts
 *
 * Model for `referral_code` (HOS-3055, spec §8): one opaque code per referrer.
 * There is no soft delete: a code is stable for the life of the account.
 */
import { BaseModelImpl } from '../../base/base.model.ts';
import type { SelectReferralCode } from '../../schemas/vertical/referral.dbschema.ts';
import { referralCodes } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Model for referral codes. */
export class ReferralCodeModel extends BaseModelImpl<SelectReferralCode> {
    protected table = referralCodes;
    public entityName = 'referral_code';

    protected getTableName(): string {
        return 'referralCodes';
    }

    /**
     * Finds the code of one user.
     *
     * @param input.userId - The referrer
     * @param input.tx - Optional transaction client
     * @returns The code row, or `null` when the user has none yet
     */
    async findByUserId(input: { readonly userId: string; readonly tx?: DrizzleClient }): Promise<{
        readonly referralCode: SelectReferralCode | null;
    }> {
        return { referralCode: await this.findOne({ userId: input.userId }, input.tx) };
    }

    /**
     * Finds the row that owns a code. The code is matched exactly as stored
     * (uppercase); normalise input with `ReferralCodeValueSchema` first.
     *
     * @param input.code - The stored code
     * @param input.tx - Optional transaction client
     * @returns The code row, or `null` when no user owns it
     */
    async findByCode(input: { readonly code: string; readonly tx?: DrizzleClient }): Promise<{
        readonly referralCode: SelectReferralCode | null;
    }> {
        return { referralCode: await this.findOne({ code: input.code }, input.tx) };
    }

    /**
     * Inserts a code for a user unless it would break a unique rule
     * (`uq_referral_code_user_id` or `uq_referral_code_code`). The insert is a
     * single `ON CONFLICT DO NOTHING`, so two concurrent callers never raise:
     * the loser gets `null` and tells the two cases apart by re-reading the
     * user's code (HOS-3056).
     *
     * @param input.userId - The referrer
     * @param input.code - The already-normalised code to store
     * @param input.tx - Optional transaction client
     * @returns The inserted row, or `null` when a unique rule refused it
     */
    async insertIfAbsent(input: {
        readonly userId: string;
        readonly code: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referralCode: SelectReferralCode | null }> {
        const rows = await this.getClient(input.tx)
            .insert(referralCodes)
            .values({ userId: input.userId, code: input.code })
            .onConflictDoNothing()
            .returning();
        return { referralCode: rows[0] ?? null };
    }
}

/** Shared instance. */
export const referralCodeModel = new ReferralCodeModel();
