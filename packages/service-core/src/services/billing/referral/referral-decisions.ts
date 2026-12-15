import type { ReferralStatus } from '@repo/schemas';

/**
 * Pure decisions of the referral lifecycle steps HOS-3057 owns (spec §7.1, §7.3).
 * They read nothing and write nothing: the services in this folder lock the
 * referral row, ask these functions what to do, and write the answer.
 */

/** The referral columns a qualification or a void decides on. */
export interface ReferralDecisionRow {
    readonly status: ReferralStatus;
    readonly firstChargePaymentId: string | null;
}

/** What a credited charge does to the payer's referral. */
export type ReferralQualificationDecision =
    | { readonly action: 'QUALIFY' }
    | { readonly action: 'VOID_PRIOR_SUBSCRIBER' }
    | {
          readonly action: 'NONE';
          readonly reason:
              | 'NOT_FIRST_CHARGE'
              | 'NO_REFERRAL'
              | 'ALREADY_RECORDED'
              | 'NOT_SIGNED_UP';
      };

/**
 * Decides what a credited charge does to the payer's referral (AC-8, AC-10).
 *
 * Only the first credited charge of a PRINCIPAL subscription counts. A referral
 * that already recorded this payment, or that is past `SIGNED_UP`, is left
 * alone, which is what makes a replayed notice change nothing. A payer who had
 * a paid subscription before this one is voided `PRIOR_SUBSCRIBER` instead of
 * qualifying.
 *
 * @param input.isFirstCharge - Whether the credited charge is its subscription's first
 * @param input.paymentId - The credited payment
 * @param input.referral - The payer's referral, or `null` when the payer was not referred
 * @param input.hadPriorSubscription - Whether the payer had a paid subscription before this one
 * @returns The action to take
 */
export function decideReferralQualification(input: {
    readonly isFirstCharge: boolean;
    readonly paymentId: string;
    readonly referral: ReferralDecisionRow | null;
    readonly hadPriorSubscription: boolean;
}): ReferralQualificationDecision {
    const { referral } = input;
    if (!referral) return { action: 'NONE', reason: 'NO_REFERRAL' };
    if (referral.firstChargePaymentId === input.paymentId)
        return { action: 'NONE', reason: 'ALREADY_RECORDED' };
    if (referral.status !== 'SIGNED_UP') return { action: 'NONE', reason: 'NOT_SIGNED_UP' };
    if (!input.isFirstCharge) return { action: 'NONE', reason: 'NOT_FIRST_CHARGE' };
    if (input.hadPriorSubscription) return { action: 'VOID_PRIOR_SUBSCRIBER' };
    return { action: 'QUALIFY' };
}

/** The statuses a refund or chargeback of the first charge still voids (spec §7.1). */
export const VOIDABLE_BY_PAYMENT_STATUSES = [
    'SIGNED_UP',
    'QUALIFYING'
] as const satisfies readonly ReferralStatus[];

/** What a refund or chargeback of a payment does to the referral that payment qualified. */
export type ReferralVoidDecision =
    | { readonly action: 'VOID' }
    | { readonly action: 'NONE'; readonly reason: 'NO_REFERRAL' | 'NOT_VOIDABLE' };

/**
 * Decides whether a refund or chargeback voids a referral (AC-9).
 *
 * Only a referral still before its hold (`SIGNED_UP` or `QUALIFYING`) is voided.
 * Once it is `QUALIFIED` or `REWARDED` the hold is over and a refund no longer
 * touches it; a `VOIDED` one stays as it was voided first.
 *
 * @param input.referral - The referral whose first charge is the refunded payment, or `null`
 * @returns The action to take
 */
export function decideReferralVoid(input: {
    readonly referral: ReferralDecisionRow | null;
}): ReferralVoidDecision {
    if (!input.referral) return { action: 'NONE', reason: 'NO_REFERRAL' };
    if (!(VOIDABLE_BY_PAYMENT_STATUSES as readonly string[]).includes(input.referral.status))
        return { action: 'NONE', reason: 'NOT_VOIDABLE' };
    return { action: 'VOID' };
}
