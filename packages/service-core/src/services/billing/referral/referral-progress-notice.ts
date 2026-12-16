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
 */
export const REFERRAL_PROGRESS_KINDS = ['SIGNED_UP', 'FIRST_PAYMENT', 'CAP_REACHED'] as const;

/** One progress step. */
export type ReferralProgressKind = (typeof REFERRAL_PROGRESS_KINDS)[number];

/**
 * Payload of `referral.progress`; the renderer validates it strictly
 * (`ReferralProgressPayloadSchema` in `@repo/notifications`).
 *
 * - `refereeDisplayName` is a masked first name, NEVER an email.
 * - `holdDays` (`referral_program.hold_days`) travels with `FIRST_PAYMENT` only.
 * - `annualCapMonths` (`referral_program.annual_cap_months`) travels with `CAP_REACHED` only.
 * - No monetary amount travels in this mail.
 */
export interface ReferralProgressPayload {
    readonly referralId: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly kind: ReferralProgressKind;
    readonly refereeDisplayName: string;
    readonly holdDays?: number;
    readonly annualCapMonths?: number;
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
