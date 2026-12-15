import type { DrizzleClient } from '@repo/db';
import {
    and,
    eq,
    inArray,
    ne,
    payments,
    referralPrograms,
    referrals,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type ReferralStatus,
    type ReferralVoidReason,
    ReferralVoidReasonSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import {
    decideReferralVoid,
    type ReferralVoidDecision,
    VOIDABLE_BY_PAYMENT_STATUSES
} from './referral-decisions';
import { lockReferral } from './referral-lock';

const logger = createLogger('referral-void');

/** The singleton `referral_program` row (`ck_referral_program_single_row`). */
const REFERRAL_PROGRAM_ID = 1;

/**
 * The payment states that count as a second credited charge for the hold. A
 * second charge refunded in full does not prove a paying customer, so it does
 * not meet the hold.
 */
const SECOND_CHARGE_STATUSES = ['SUCCEEDED', 'PARTIALLY_REFUNDED'];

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
    /** When the refund took effect or the chargeback was registered; stored as `voided_at`. */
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
 * Whether the referee has a credited charge other than their first one, in any
 * of their subscriptions: the "second credited charge" that meets the hold.
 *
 * @param input.tx - The caller's transaction
 * @param input.refereeUserId - The referee
 * @param input.firstChargePaymentId - The referral's first charge
 * @returns `{ hasSecondCharge }`
 */
export async function readHasSecondCharge(input: {
    readonly tx: DrizzleClient;
    readonly refereeUserId: string;
    readonly firstChargePaymentId: string;
}): Promise<{ readonly hasSecondCharge: boolean }> {
    const [row] = await input.tx
        .select({ id: payments.id })
        .from(payments)
        .innerJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
        .where(
            and(
                eq(subscriptions.userId, input.refereeUserId),
                ne(payments.id, input.firstChargePaymentId),
                inArray(payments.status, SECOND_CHARGE_STATUSES)
            )
        )
        .limit(1);
    return { hasSecondCharge: row !== undefined };
}

/**
 * Voids the referral whose first charge is the given payment, when the refund
 * or chargeback happens before the hold is met (AC-9, spec D4): the referral is
 * `SIGNED_UP` or `QUALIFYING`, the event is before `first_charge_at +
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
        voidable && referral
            ? await readHasSecondCharge({
                  tx,
                  refereeUserId: referral.refereeUserId,
                  firstChargePaymentId: input.paymentId
              })
            : { hasSecondCharge: false };
    const decision = decideReferralVoid({
        referral: referral
            ? {
                  status: referral.status as ReferralStatus,
                  firstChargePaymentId: referral.firstChargePaymentId
              }
            : null,
        firstChargeAt: referral?.firstChargeAt ?? null,
        holdDays,
        eventAt: input.at,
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
