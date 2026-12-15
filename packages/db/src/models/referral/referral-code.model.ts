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
}

/** Shared instance. */
export const referralCodeModel = new ReferralCodeModel();
