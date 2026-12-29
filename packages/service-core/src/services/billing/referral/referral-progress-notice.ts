/**
 * The `referral.progress` outbox mail (HOS-3103): what a referrer is told while
 * a referral moves towards its reward, before (or instead of) the
 * `referral.reward-earned` mail.
 *
 * @module referral-progress-notice
 */
import { buildEmailDedupKey, buildEventOccurrence, EmailOutboxKeyError } from '@repo/db';

/** Outbox template of the referral progress mails (HOS-3103). */
export const REFERRAL_PROGRESS_TEMPLATE = 'referral.progress';

/**
 * Which progress step the mail announces. Each one is sent at most once per
 * referral (see {@link buildReferralProgressDedupKey}).
 *
 * - `SIGNED_UP`: the referee created their account through the referrer's link.
 * - `FIRST_PAYMENT`: the referee's first charge was credited and the hold started.
 * - `CAP_REACHED`: the referral was recorded `OVER_CAP`; no month is granted for it.
 * - `MONTH_BANKED`: the earned month was banked for a durable reason
 *   (`isDurableBankReason`); it applies on its own later, and the
 *   `referral.reward-earned` mail is sent then.
 */
export const REFERRAL_PROGRESS_KINDS = [
    'SIGNED_UP',
    'FIRST_PAYMENT',
    'CAP_REACHED',
    'MONTH_BANKED'
] as const;

/** One progress step. */
export type ReferralProgressKind = (typeof REFERRAL_PROGRESS_KINDS)[number];

/**
 * Why a month was banked, as the mail can say it in plain words. The raw bank
 * reasons (`COURTESY_REFUSED:<preflight reason>`, `TRIAL_REJECTED:<reason>`,
 * `NO_SUBSCRIPTION`, `AGREEMENT_ONLY`, ...) are internal codes and never travel in the payload.
 */
export const REFERRAL_BANK_REASON_KINDS = [
    'ANNUAL_PLAN',
    'SUBSCRIPTION_PAUSED',
    'PERMANENT_GRANT',
    'MANUAL_PAYMENT',
    'NO_SUBSCRIPTION',
    'AGREEMENT_ONLY',
    'TRIAL_NOT_EXTENDABLE',
    'OTHER'
] as const;

/** One plain-words bank reason. */
export type ReferralBankReasonKind = (typeof REFERRAL_BANK_REASON_KINDS)[number];

/** Courtesy preflight refusals the mail names; any other refusal reads as `OTHER`. */
const COURTESY_REFUSAL_TO_PLAIN: Readonly<Record<string, ReferralBankReasonKind>> = {
    NOT_MONTHLY: 'ANNUAL_PLAN',
    SUBSCRIPTION_PAUSED: 'SUBSCRIPTION_PAUSED',
    LIVE_GRANT_ANCHOR: 'PERMANENT_GRANT',
    NO_PROVIDER_LINK: 'MANUAL_PAYMENT'
};

/**
 * Maps a durable bank reason to what the mail tells the referrer.
 *
 * @param reason - The raw bank reason the engine recorded
 * @returns The plain-words reason kind
 */
export function toPlainBankReason(reason: string): ReferralBankReasonKind {
    if (reason === 'NO_SUBSCRIPTION' || reason === 'AGREEMENT_ONLY') return reason;
    if (reason.startsWith('TRIAL_REJECTED:')) return 'TRIAL_NOT_EXTENDABLE';
    if (reason.startsWith('COURTESY_REFUSED:'))
        return COURTESY_REFUSAL_TO_PLAIN[reason.slice('COURTESY_REFUSED:'.length)] ?? 'OTHER';
    return 'OTHER';
}

/**
 * Payload of `referral.progress`; the renderer validates it strictly
 * (`ReferralProgressPayloadSchema` in `@repo/notifications`).
 *
 * - `refereeDisplayName` is a masked first name, NEVER an email.
 * - `holdDays` (`referral_program.hold_days`) travels with `FIRST_PAYMENT` only.
 * - `annualCapMonths` (`referral_program.annual_cap_months`) travels with `CAP_REACHED` only.
 * - `months` and `bankReason` travel with `MONTH_BANKED` only.
 * - No monetary amount travels in this mail.
 */
export interface ReferralProgressPayload {
    readonly referralId: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly kind: ReferralProgressKind;
    readonly refereeDisplayName: string;
    readonly holdDays?: number;
    readonly annualCapMonths?: number;
    readonly months?: number;
    readonly bankReason?: ReferralBankReasonKind;
}

/**
 * Builds the dedup key of one progress mail: unique per (referral, kind), so a
 * replayed credit, a repaired qualification or a second sweep converge on the
 * outbox row the first trigger wrote.
 *
 * @param input.referrerUserId - The referrer who receives the mail
 * @param input.referralId - The referral the step belongs to
 * @param input.kind - The progress step
 * @returns The outbox dedup key
 * @throws EmailOutboxKeyError when a part is empty or contains `|`
 */
export function buildReferralProgressDedupKey(input: {
    readonly referrerUserId: string;
    readonly referralId: string;
    readonly kind: ReferralProgressKind;
}): string {
    if (input.referralId.trim() === '')
        throw new EmailOutboxKeyError('referralId', 'must not be empty');
    return buildEmailDedupKey({
        recipient: input.referrerUserId,
        template: REFERRAL_PROGRESS_TEMPLATE,
        occurrence: buildEventOccurrence({
            eventId: `referral-progress:${input.referralId}:${input.kind}`
        })
    });
}
