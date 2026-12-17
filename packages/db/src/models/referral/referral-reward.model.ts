/**
 * @file referral-reward.model.ts
 *
 * Model for `referral_reward` (HOS-3055, spec §8): at most one reward per
 * referral. There is no soft delete: a reward ends as `VOIDED`, never deleted.
 */
import { BaseModelImpl } from '../../base/base.model.ts';
import type { SelectReferralReward } from '../../schemas/vertical/referral.dbschema.ts';
import { referralRewards } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Model for referral rewards. */
export class ReferralRewardModel extends BaseModelImpl<SelectReferralReward> {
    protected table = referralRewards;
    public entityName = 'referral_reward';

    protected getTableName(): string {
        return 'referralRewards';
    }

    /**
     * Finds the reward of one referral (at most one, `uq_referral_reward_referral_id`).
     *
     * @param input.referralId - The referral
     * @param input.tx - Optional transaction client
     * @returns The reward, or `null` when none was created yet
     */
    async findByReferralId(input: {
        readonly referralId: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referralReward: SelectReferralReward | null }> {
        return { referralReward: await this.findOne({ referralId: input.referralId }, input.tx) };
    }
}

/** Shared instance. */
export const referralRewardModel = new ReferralRewardModel();
