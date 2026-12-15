import { z } from 'zod';
import { ReferralRewardEarned } from '../../templates/billing/referral-reward-earned.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Outbox template mailed to a referrer when a referral earns them a reward (HOS-3061). */
export const REFERRAL_REWARD_EARNED_TEMPLATE = 'referral.reward-earned';

/** What the reward was applied (or banked) as. Mirrors `REFERRAL_REWARD_KIND_VALUES` of `@repo/schemas`. */
export const REFERRAL_REWARD_EARNED_KINDS = [
    'COURTESY_MONTH',
    'TRIAL_EXTENSION',
    'BANKED_MONTH'
] as const;

/**
 * Payload of `referral.reward-earned`.
 *
 * - `refereeDisplayName` is a masked first name, never an email: a value with `@` is refused.
 * - `trialDays` is required for `TRIAL_EXTENSION` and ignored otherwise.
 * - `resumeOn` (`YYYY-MM-DD`) is the date the charge resumes after a `COURTESY_MONTH`.
 * - No monetary amount travels in this mail.
 */
export const ReferralRewardEarnedPayloadSchema = z
    .strictObject({
        referralId: z.string().min(1),
        locale: z.enum(['es', 'en', 'pt']),
        rewardKind: z.enum(REFERRAL_REWARD_EARNED_KINDS),
        months: z.number().int().positive(),
        trialDays: z.number().int().positive().optional(),
        refereeDisplayName: z
            .string()
            .trim()
            .min(1)
            .refine((value) => !value.includes('@'), 'The referee is never identified by email'),
        resumeOn: z.iso.date().optional()
    })
    .refine(
        (payload) => payload.rewardKind !== 'TRIAL_EXTENSION' || payload.trialDays !== undefined,
        {
            message: 'A trial extension names its days',
            path: ['trialDays']
        }
    );

/** Payload of `referral.reward-earned`. */
export type ReferralRewardEarnedPayload = z.infer<typeof ReferralRewardEarnedPayloadSchema>;

/** Facts the API turns into localized copy. */
export interface ReferralRewardEarnedMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly rewardKind: ReferralRewardEarnedPayload['rewardKind'];
    readonly months: number;
    /** Days added to the trial; `null` unless the reward is a trial extension. */
    readonly trialDays: number | null;
    readonly refereeDisplayName: string;
    /** Date the charge resumes, or `null` when the payload carries none. */
    readonly resumeOn: string | null;
}

/** Localized copy of the mail. */
export interface ReferralRewardEarnedMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type ReferralRewardEarnedMailCopyResolver = (
    input: ReferralRewardEarnedMailCopyInput
) => ReferralRewardEarnedMailCopy;

/** Renderer of `referral.reward-earned`. */
export function createReferralRewardEarnedRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: ReferralRewardEarnedMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        [REFERRAL_REWARD_EARNED_TEMPLATE]: ({ row }) => {
            const parsed = ReferralRewardEarnedPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid referral reward earned payload');
            const data = parsed.data;
            const copy = input.resolveCopy({
                locale: data.locale,
                rewardKind: data.rewardKind,
                months: data.months,
                trialDays: data.rewardKind === 'TRIAL_EXTENSION' ? (data.trialDays ?? null) : null,
                refereeDisplayName: data.refereeDisplayName,
                resumeOn: data.rewardKind === 'COURTESY_MONTH' ? (data.resumeOn ?? null) : null
            });
            return {
                subject: copy.subject,
                react: (
                    <ReferralRewardEarned
                        {...copy}
                        baseUrl={input.siteUrl.replace(/\/$/, '')}
                        locale={data.locale}
                    />
                )
            };
        }
    };
}
