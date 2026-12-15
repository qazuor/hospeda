import { buildEmailDedupKey, buildEventOccurrence, EmailOutboxKeyError } from '@repo/db';
import type { ReferralRewardKind } from '@repo/schemas';

/** Outbox template mailed to a referrer when a referral earns them a reward (HOS-3061). */
export const REFERRAL_REWARD_EARNED_TEMPLATE = 'referral.reward-earned';

/**
 * Payload of `referral.reward-earned`; the renderer validates it strictly
 * (`ReferralRewardEarnedPayloadSchema` in `@repo/notifications`).
 *
 * - `refereeDisplayName` is a masked first name, NEVER an email.
 * - `trialDays` is required for `TRIAL_EXTENSION`.
 * - `resumeOn` (`YYYY-MM-DD`) is the date the charge resumes after a `COURTESY_MONTH`.
 * - No monetary amount travels in this mail.
 */
export interface ReferralRewardEarnedPayload {
    readonly referralId: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly rewardKind: ReferralRewardKind;
    readonly months: number;
    readonly trialDays?: number;
    readonly refereeDisplayName: string;
    readonly resumeOn?: string;
}

/**
 * Builds the dedup key of the reward mail: one mail per rewarded referral, whatever the recipient
 * row or the retry. The event id is `referral-reward:<referralId>`, so a reward that is first
 * banked and later applied still converges on the same key.
 *
 * @param input.referrerUserId - The referrer who receives the mail
 * @param input.referralId - The rewarded referral
 * @returns The outbox dedup key
 * @throws EmailOutboxKeyError when a part is empty or contains `|`
 */
export function buildReferralRewardEarnedDedupKey(input: {
    readonly referrerUserId: string;
    readonly referralId: string;
}): string {
    if (input.referralId.trim() === '')
        throw new EmailOutboxKeyError('referralId', 'must not be empty');
    return buildEmailDedupKey({
        recipient: input.referrerUserId,
        template: REFERRAL_REWARD_EARNED_TEMPLATE,
        occurrence: buildEventOccurrence({ eventId: `referral-reward:${input.referralId}` })
    });
}
