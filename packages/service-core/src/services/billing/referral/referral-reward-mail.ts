/**
 * Enqueues `referral.reward-earned` (HOS-3061) from the reward engine
 * (HOS-3060). Runs inside the transaction that writes the reward's first
 * outcome, so the mail commits only with it.
 *
 * Only for an APPLIED month (courtesy or trial). A banked month is announced
 * by the `MONTH_BANKED` progress mail (HOS-3103), and this mail goes out when
 * the banked month is later applied.
 *
 * Exactly once per referral: the dedup key is
 * `buildReferralRewardEarnedDedupKey({ referrerUserId, referralId })`, so a
 * replayed confirmation or a second sweep converge on the first outbox row.
 *
 * @module referral-reward-mail
 */
import type { DrizzleClient } from '@repo/db';
import { emailOutboxModel, eq, partnerApplicationModel, users } from '@repo/db';
import { createLogger } from '@repo/logger';
import { getLocalDateString } from '@repo/utils';
import { resolveRefereeMailName } from './mask-first-name';
import {
    buildReferralRewardEarnedDedupKey,
    REFERRAL_REWARD_EARNED_TEMPLATE,
    type ReferralRewardEarnedKind,
    type ReferralRewardEarnedPayload
} from './referral-reward-earned-notice';

const logger = createLogger('referral-reward-mail');

/** What happened to the mail. */
export type ReferralRewardMailOutcome = 'ENQUEUED' | 'ALREADY_ENQUEUED' | 'NO_RECIPIENT';

/**
 * Enqueues the reward mail once.
 *
 * @param input.tx - The confirmation transaction
 * @param input.referralId - The rewarded referral
 * @param input.referrerUserId - The recipient
 * @param input.refereeUserId - Named only by the masked first name, never by email
 * @param input.rewardKind - The kind the reward has after this outcome
 * @param input.months - `referral_reward.months`
 * @param input.trialDays - Days added, for a trial extension
 * @param input.resumeOn - The date the charge resumes, for an applied courtesy month
 * @returns The mail outcome
 */
export async function enqueueReferralRewardMail(input: {
    readonly tx: DrizzleClient;
    readonly referralId: string;
    readonly referrerUserId: string;
    readonly refereeUserId: string;
    readonly rewardKind: ReferralRewardEarnedKind;
    readonly months: number;
    readonly trialDays?: number;
    readonly resumeOn?: Date;
}): Promise<{ readonly outcome: ReferralRewardMailOutcome }> {
    const { tx } = input;
    const [referrer] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.referrerUserId))
        .limit(1);
    if (!referrer?.email) {
        logger.warn({ referralId: input.referralId }, 'No referrer email for the reward mail');
        return { outcome: 'NO_RECIPIENT' };
    }
    const [referee] = await tx
        .select({ firstName: users.firstName })
        .from(users)
        .where(eq(users.id, input.refereeUserId))
        .limit(1);
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx,
        email: referrer.email
    });
    const { name } = resolveRefereeMailName({ firstName: referee?.firstName, locale });
    const payload: ReferralRewardEarnedPayload = {
        referralId: input.referralId,
        locale,
        rewardKind: input.rewardKind,
        months: input.months,
        refereeDisplayName: name,
        ...(input.rewardKind === 'TRIAL_EXTENSION' && input.trialDays !== undefined
            ? { trialDays: input.trialDays }
            : {}),
        ...(input.rewardKind === 'COURTESY_MONTH' && input.resumeOn
            ? { resumeOn: getLocalDateString({ instant: input.resumeOn }) }
            : {})
    };
    const result = await emailOutboxModel.enqueue(
        {
            recipientUserId: input.referrerUserId,
            recipientEmail: referrer.email,
            template: REFERRAL_REWARD_EARNED_TEMPLATE,
            payload: { ...payload },
            dedupKey: buildReferralRewardEarnedDedupKey({
                referrerUserId: input.referrerUserId,
                referralId: input.referralId
            })
        },
        tx
    );
    return { outcome: result.enqueued ? 'ENQUEUED' : 'ALREADY_ENQUEUED' };
}
