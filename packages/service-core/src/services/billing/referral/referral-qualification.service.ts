import type { DrizzleClient, SelectReferral } from '@repo/db';
import { and, coveredPeriods, eq, inArray, ne, referrals, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type ReferralStatus,
    type ReferralVoidReason,
    ReferralVoidReasonSchema
} from '@repo/schemas';
import { z } from 'zod';
import {
    decideReferralQualification,
    decideReferralVoid,
    type ReferralQualificationDecision,
    type ReferralVoidDecision,
    VOIDABLE_BY_PAYMENT_STATUSES
} from './referral-decisions';

const logger = createLogger('referral-qualification');

/** The subscription columns a qualification reads from the credited charge's subscription. */
export interface QualifyingSubscription {
    readonly id: string;
    readonly userId: string | null;
    readonly class: string;
}

/** Input of {@link qualifyReferralOnCredit}. */
export interface QualifyReferralOnCreditInput {
    /** The credit transaction (P1). The referral row is locked in it. */
    readonly tx: DrizzleClient;
    /** The payment `creditPayment` just turned `SUCCEEDED`. */
    readonly paymentId: string;
    /** The subscription the payment belongs to; `undefined` for a one-time add-on charge. */
    readonly subscription: QualifyingSubscription | undefined;
    /** Whether the charge is its subscription's first credited charge (P1's ledger read). */
    readonly isFirstCharge: boolean;
    /** The credit instant, stored as `first_charge_at` (the hold counts from it). */
    readonly creditedAt: Date;
}

/** Result of {@link qualifyReferralOnCredit}. */
export interface QualifyReferralOnCreditResult {
    readonly decision: ReferralQualificationDecision;
    /** The referral the decision was taken on, when the payer was referred. */
    readonly referralId: string | null;
}

/**
 * The port `creditPayment` runs inside its transaction for the referral program
 * (HOS-3057, spec §7.3). The default is {@link qualifyReferralOnCredit}; tests
 * may replace it.
 */
export interface ReferralQualification {
    qualifyOnCredit(input: QualifyReferralOnCreditInput): Promise<QualifyReferralOnCreditResult>;
}

const qualifyInputSchema = z.object({
    paymentId: z.uuid(),
    isFirstCharge: z.boolean(),
    creditedAt: z.date()
});

/**
 * Locks the referee's referral `FOR UPDATE` in the caller's transaction.
 *
 * @param input.tx - The caller's transaction
 * @param input.where - Which referral to lock
 * @returns The locked referral, or `null`
 */
async function lockReferral(input: {
    readonly tx: DrizzleClient;
    readonly where: ReturnType<typeof eq>;
}): Promise<{ readonly referral: SelectReferral | null }> {
    const [referral] = await input.tx
        .select()
        .from(referrals)
        .where(input.where)
        .limit(1)
        .for('update');
    return { referral: referral ?? null };
}

/**
 * Whether the user had a paid subscription other than the one being charged, in
 * any vertical: a covered period, open or released, on any other of their
 * subscriptions. A checkout abandoned before its first charge leaves no covered
 * period, so it does not make the user a prior subscriber.
 *
 * @param input.tx - The caller's transaction
 * @param input.userId - The payer
 * @param input.subscriptionId - The subscription being charged now
 * @returns `{ hadPriorSubscription }`
 */
export async function readHadPriorSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly subscriptionId: string;
}): Promise<{ readonly hadPriorSubscription: boolean }> {
    const [row] = await input.tx
        .select({ id: coveredPeriods.id })
        .from(coveredPeriods)
        .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
        .where(
            and(eq(subscriptions.userId, input.userId), ne(subscriptions.id, input.subscriptionId))
        )
        .limit(1);
    return { hadPriorSubscription: row !== undefined };
}

/**
 * P1's referral step (AC-8, AC-10). Runs inside `creditPayment`'s transaction,
 * after the payment turned `SUCCEEDED` and before commit.
 *
 * When the credited charge is the first of a PRINCIPAL subscription and its
 * payer has a `SIGNED_UP` referral, the referral moves to `QUALIFYING` with
 * `first_charge_payment_id` and `first_charge_at`. When the payer had a paid
 * subscription before this one, it moves to `VOIDED` (`PRIOR_SUBSCRIBER`)
 * instead, still recording the payment. Anything else changes nothing, so a
 * replay is a no-op. The referral row is locked `FOR UPDATE`.
 *
 * @param input - See {@link QualifyReferralOnCreditInput}
 * @returns The decision and the referral it was taken on
 */
export async function qualifyReferralOnCredit(
    input: QualifyReferralOnCreditInput
): Promise<QualifyReferralOnCreditResult> {
    qualifyInputSchema.parse(input);
    const { tx, subscription } = input;
    if (subscription?.class !== 'PRINCIPAL' || !subscription.userId)
        return { decision: { action: 'NONE', reason: 'NOT_FIRST_CHARGE' }, referralId: null };
    if (!input.isFirstCharge)
        return { decision: { action: 'NONE', reason: 'NOT_FIRST_CHARGE' }, referralId: null };

    const { referral } = await lockReferral({
        tx,
        where: eq(referrals.refereeUserId, subscription.userId)
    });
    const { hadPriorSubscription } =
        referral?.status === 'SIGNED_UP'
            ? await readHadPriorSubscription({
                  tx,
                  userId: subscription.userId,
                  subscriptionId: subscription.id
              })
            : { hadPriorSubscription: false };
    const decision = decideReferralQualification({
        isFirstCharge: input.isFirstCharge,
        paymentId: input.paymentId,
        referral: referral
            ? {
                  status: referral.status as ReferralStatus,
                  firstChargePaymentId: referral.firstChargePaymentId
              }
            : null,
        hadPriorSubscription
    });
    if (!referral || decision.action === 'NONE')
        return { decision, referralId: referral?.id ?? null };

    const now = input.creditedAt;
    const voided = decision.action === 'VOID_PRIOR_SUBSCRIBER';
    await tx
        .update(referrals)
        .set({
            status: voided ? 'VOIDED' : 'QUALIFYING',
            firstChargePaymentId: input.paymentId,
            firstChargeAt: now,
            ...(voided
                ? {
                      voidedAt: now,
                      voidedReason: 'PRIOR_SUBSCRIBER' satisfies ReferralVoidReason,
                      voidedBy: null
                  }
                : {}),
            updatedAt: now
        })
        .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'SIGNED_UP')));
    logger.info(
        { referralId: referral.id, paymentId: input.paymentId, action: decision.action },
        'Referral first charge recorded'
    );
    return { decision, referralId: referral.id };
}

/** The production referral port `creditPayment` uses when none is injected. */
export const defaultReferralQualification: ReferralQualification = {
    qualifyOnCredit: qualifyReferralOnCredit
};

/** The void reasons a payment event can carry (spec §7.3). */
export type PaymentVoidReason = Extract<ReferralVoidReason, 'REFUNDED' | 'CHARGEBACK'>;

/** Input of {@link voidReferralForPayment}. */
export interface VoidReferralForPaymentInput {
    /** The refund's or chargeback's transaction. The referral row is locked in it. */
    readonly tx: DrizzleClient;
    /** The refunded or charged-back payment. */
    readonly paymentId: string;
    /** `REFUNDED` for an executed refund, `CHARGEBACK` for a registered chargeback. */
    readonly reason: PaymentVoidReason;
    /** The instant stored as `voided_at`. */
    readonly at: Date;
}

/** Result of {@link voidReferralForPayment}. */
export interface VoidReferralForPaymentResult {
    readonly decision: ReferralVoidDecision;
    readonly referralId: string | null;
}

const voidInputSchema = z.object({
    paymentId: z.uuid(),
    reason: ReferralVoidReasonSchema.extract(['REFUNDED', 'CHARGEBACK']),
    at: z.date()
});

/**
 * Voids the referral whose first charge is the given payment, when it is still
 * before its hold (AC-9): a `SIGNED_UP` or `QUALIFYING` referral becomes
 * `VOIDED` with `REFUNDED` or `CHARGEBACK`. A `QUALIFIED`, `REWARDED` or already
 * `VOIDED` referral is left alone, and so is a payment that qualified nobody.
 * Idempotent. The referral row is locked `FOR UPDATE` in the caller's transaction.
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
    const decision = decideReferralVoid({
        referral: referral
            ? {
                  status: referral.status as ReferralStatus,
                  firstChargePaymentId: referral.firstChargePaymentId
              }
            : null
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
