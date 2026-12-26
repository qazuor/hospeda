import type { DrizzleClient } from '@repo/db';
import {
    and,
    coveredPeriods,
    eq,
    gt,
    inArray,
    ne,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    referralPrograms,
    referrals,
    refunds,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type ReferralStatus,
    type ReferralVoidReason,
    ReferralVoidReasonSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { notExists } from 'drizzle-orm';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import {
    decideReferralVoid,
    type ReferralVoidDecision,
    VOIDABLE_BY_PAYMENT_STATUSES
} from './referral-decisions';
import { readReferralFirstCharge } from './referral-first-charge';
import { lockReferral } from './referral-lock';

const logger = createLogger('referral-void');

/** The singleton `referral_program` row (`ck_referral_program_single_row`). */
const REFERRAL_PROGRAM_ID = 1;

/**
 * The only payment state that counts as a second credited charge for the hold.
 * A second charge refunded in full or in part does not prove a paying customer,
 * so `PARTIALLY_REFUNDED` and `REFUNDED` do not meet the hold.
 */
const SECOND_CHARGE_STATUS = 'SUCCEEDED';

/** The void reasons a payment event can carry (spec §7.3). */
export type PaymentVoidReason = Extract<ReferralVoidReason, 'REFUNDED' | 'CHARGEBACK'>;

/** Input of {@link voidReferralForPayment}. */
export interface VoidReferralForPaymentInput {
    /** The refund's or chargeback's transaction (or savepoint). The referral row is locked in it. */
    readonly tx: DrizzleClient;
    /** The refunded or charged-back payment. */
    readonly paymentId: string;
    /** `REFUNDED` for an executed refund, `CHARGEBACK` for a registered chargeback. */
    readonly reason: PaymentVoidReason;
    /**
     * When the refund took effect (`refund.executed_at`) or the chargeback was registered
     * (the payment's earliest hang on a CONTRACARGO mark). The hold is judged at this
     * instant, never at processing time, so a late notice or a sweep catch-up still voids.
     */
    readonly eventAt: Date;
    /** Processing instant, stored as `voided_at`. */
    readonly at: Date;
}

/** Result of {@link voidReferralForPayment}. */
export interface VoidReferralForPaymentResult {
    readonly decision: ReferralVoidDecision;
    readonly referralId: string | null;
}

/**
 * The port the refund and chargeback paths call (HOS-3057). The default is
 * {@link voidReferralForPayment}; tests may replace it.
 */
export interface ReferralPaymentVoid {
    voidForPayment(input: VoidReferralForPaymentInput): Promise<VoidReferralForPaymentResult>;
}

const voidInputSchema = z.object({
    paymentId: z.uuid(),
    reason: ReferralVoidReasonSchema.extract(['REFUNDED', 'CHARGEBACK']),
    eventAt: z.date(),
    at: z.date()
});

/**
 * Reads `referral_program.hold_days` (never hardcoded, spec D4).
 *
 * @param input.tx - The caller's transaction
 * @returns `{ holdDays }`
 * @throws ServiceError `REFERRAL_PROGRAM_MISSING` when the seeded row is absent
 */
async function readHoldDays(input: {
    readonly tx: DrizzleClient;
}): Promise<{ readonly holdDays: number }> {
    const [program] = await input.tx
        .select({ holdDays: referralPrograms.holdDays })
        .from(referralPrograms)
        .where(eq(referralPrograms.id, REFERRAL_PROGRAM_ID))
        .limit(1);
    if (!program)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Referral program row is missing',
            undefined,
            'REFERRAL_PROGRAM_MISSING'
        );
    return { holdDays: program.holdDays };
}

/**
 * Whether the referee has a second credited charge that meets the hold: a
 * RENEWAL OF THE SAME SUBSCRIPTION as the first charge (same
 * `subscription_id`, HOS-3060 review decision M4), still credited, whose
 * covered period was credited strictly after the referral's `first_charge_at`.
 * A charge on another subscription, even another PRINCIPAL of the referee, no
 * longer meets the hold early: the referral waits for the hold days instead. Both instants are P1's credit time
 * (`covered_period.credited_at` and `first_charge_at` are the same
 * `clock.now()` of their credit), so the comparison is consistent.
 *
 * Not counted: add-on charges (one-time instances have no subscription, a
 * COMPLEMENTO is not PRINCIPAL), so a cheap add-on cannot meet the hold; any
 * charge credited before or with the first one; and any charge whose money did
 * not stay (HOS-3060 security review): one refunded in full or in part (status
 * other than `SUCCEEDED`, `refunded_amount > 0`, or an `EXECUTED` refund row)
 * or charged back (hung on a `CONTRACARGO` reconciliation mark). Otherwise a
 * referee could pay twice, meet the hold, then refund or charge back both.
 *
 * The read is the charge's state now. A referral still `SIGNED_UP` or
 * `QUALIFYING` has not been granted anything, so a refund of the second charge
 * while it waits takes that charge out of the hold. Once the referral is
 * `QUALIFIED` or `REWARDED` this is never read again for it (D4).
 *
 * @param input.tx - The caller's transaction
 * @param input.refereeUserId - The referee
 * @param input.firstChargePaymentId - The referral's first charge
 * @param input.firstChargeAt - The referral's `first_charge_at`
 * @returns `{ hasSecondCharge }`
 */
export async function readHasSecondCharge(input: {
    readonly tx: DrizzleClient;
    readonly refereeUserId: string;
    readonly firstChargePaymentId: string;
    readonly firstChargeAt: Date;
}): Promise<{ readonly hasSecondCharge: boolean }> {
    const [first] = await input.tx
        .select({ subscriptionId: payments.subscriptionId })
        .from(payments)
        .where(eq(payments.id, input.firstChargePaymentId))
        .limit(1);
    if (!first?.subscriptionId) return { hasSecondCharge: false };
    const [row] = await input.tx
        .select({ id: payments.id })
        .from(payments)
        .innerJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
        .innerJoin(coveredPeriods, eq(coveredPeriods.paymentId, payments.id))
        .where(
            and(
                eq(payments.subscriptionId, first.subscriptionId),
                eq(subscriptions.userId, input.refereeUserId),
                eq(subscriptions.class, 'PRINCIPAL'),
                ne(payments.id, input.firstChargePaymentId),
                eq(payments.status, SECOND_CHARGE_STATUS),
                eq(payments.refundedAmount, 0),
                gt(coveredPeriods.creditedAt, input.firstChargeAt),
                notExists(
                    input.tx
                        .select({ id: refunds.id })
                        .from(refunds)
                        .where(
                            and(eq(refunds.paymentId, payments.id), eq(refunds.status, 'EXECUTED'))
                        )
                ),
                notExists(
                    input.tx
                        .select({ id: reconciliationMarkPayments.paymentId })
                        .from(reconciliationMarkPayments)
                        .innerJoin(
                            reconciliationMarks,
                            eq(reconciliationMarks.id, reconciliationMarkPayments.markId)
                        )
                        .where(
                            and(
                                eq(reconciliationMarkPayments.paymentId, payments.id),
                                eq(reconciliationMarks.reason, 'CONTRACARGO')
                            )
                        )
                )
            )
        )
        .limit(1);
    return { hasSecondCharge: row !== undefined };
}

/**
 * Voids the referral whose first charge is the given payment, when the refund
 * or chargeback happens before the hold is met (AC-9, spec D4): the referral is
 * `SIGNED_UP` or `QUALIFYING`, the event (`eventAt`) is before `first_charge_at +
 * hold_days`, and the referee has no second credited charge. It then becomes
 * `VOIDED` with `REFUNDED` or `CHARGEBACK`. A hold already met by time or by a
 * second charge is `HOLD_ALREADY_MET` even when the sweep has not yet moved the
 * referral to `QUALIFIED`. Idempotent. The referral row is locked `FOR UPDATE`
 * in the caller's transaction.
 *
 * @param input - See {@link VoidReferralForPaymentInput}
 * @returns The decision and the referral it was taken on
 */
export async function voidReferralForPayment(
    input: VoidReferralForPaymentInput
): Promise<VoidReferralForPaymentResult> {
    voidInputSchema.parse(input);
    const { tx } = input;
    const { referral } = await lockReferral({
        tx,
        where: eq(referrals.firstChargePaymentId, input.paymentId)
    });
    const voidable =
        referral !== null &&
        (VOIDABLE_BY_PAYMENT_STATUSES as readonly string[]).includes(referral.status);
    const { holdDays } = voidable ? await readHoldDays({ tx }) : { holdDays: 0 };
    const { hasSecondCharge } =
        voidable && referral?.firstChargeAt
            ? await readHasSecondCharge({
                  tx,
                  refereeUserId: referral.refereeUserId,
                  firstChargePaymentId: input.paymentId,
                  firstChargeAt: referral.firstChargeAt
              })
            : { hasSecondCharge: false };
    const decision = decideReferralVoid({
        referral: referral
            ? {
                  status: referral.status as ReferralStatus,
                  firstCharge: readReferralFirstCharge(referral)
              }
            : null,
        firstChargeAt: referral?.firstChargeAt ?? null,
        holdDays,
        eventAt: input.eventAt,
        hasSecondCharge
    });
    if (!referral || decision.action === 'NONE')
        return { decision, referralId: referral?.id ?? null };

    await tx
        .update(referrals)
        .set({
            status: 'VOIDED',
            voidedAt: input.at,
            voidedReason: input.reason,
            voidedBy: null,
            updatedAt: input.at
        })
        .where(
            and(
                eq(referrals.id, referral.id),
                inArray(referrals.status, [...VOIDABLE_BY_PAYMENT_STATUSES])
            )
        );
    logger.info(
        { referralId: referral.id, paymentId: input.paymentId, reason: input.reason },
        'Referral voided by its first charge'
    );
    return { decision, referralId: referral.id };
}

/** The production void port the refund and chargeback paths use when none is injected. */
export const defaultReferralPaymentVoid: ReferralPaymentVoid = {
    voidForPayment: voidReferralForPayment
};
