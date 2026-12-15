/**
 * @file referral.model.ts
 *
 * Model for `referral` (HOS-3055, spec §8): one row per referee. There is no
 * soft delete: a referral ends as `VOIDED`, never deleted.
 */
import { BaseModelImpl } from '../../base/base.model.ts';
import type { SelectReferral } from '../../schemas/vertical/referral.dbschema.ts';
import { referrals } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Model for referrals. */
export class ReferralModel extends BaseModelImpl<SelectReferral> {
    protected table = referrals;
    public entityName = 'referral';

    protected getTableName(): string {
        return 'referrals';
    }

    /**
     * Finds the referral of one referee (at most one, `uq_referral_referee_user_id`).
     *
     * @param input.refereeUserId - The referred user
     * @param input.tx - Optional transaction client
     * @returns The referral, or `null` when the user was not referred
     */
    async findByRefereeUserId(input: {
        readonly refereeUserId: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referral: SelectReferral | null }> {
        return { referral: await this.findOne({ refereeUserId: input.refereeUserId }, input.tx) };
    }
}

/** Shared instance. */
export const referralModel = new ReferralModel();
