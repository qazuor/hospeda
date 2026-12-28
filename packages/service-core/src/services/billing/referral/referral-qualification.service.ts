import type { DrizzleClient } from '@repo/db';
import { and, coveredPeriods, eq, ne, referrals, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ReferralStatus, ReferralVoidReason } from '@repo/schemas';
import { z } from 'zod';
import {
    decideReferralQualification,
    type ReferralQualificationDecision
} from './referral-decisions';
import {
    countsForReferral,
    type ReferralFirstCharge,
    readReferralFirstCharge,
    toReferralFirstChargeColumns
} from './referral-first-charge';
import { runIsolatedReferralStep } from './referral-isolation';
import { lockReferral } from './referral-lock';
import { enqueueReferralProgressMailIsolated } from './referral-progress-mail';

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
    /** The charge being credited: the payment `creditPayment` just turned `SUCCEEDED`. */
    readonly charge: ReferralFirstCharge;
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
    charge: z.object({ source: z.enum(['PAYMENT', 'MANUAL_PAYMENT']), id: z.uuid() }),
    isFirstCharge: z.boolean(),
    creditedAt: z.date()
});

/**
 * Whether the user had a paid subscription other than the one being charged, in
 * any vertical: a covered period, open or released, that `countsForReferral` on
 * any other of their subscriptions. So a previous agreement counts by either
 * payment method. A checkout abandoned before its first charge leaves no covered
 * period, so it does not make the user a prior subscriber. A manual payment (bank
 * transfer) of an ordinary subscription does not count either: it does not
 * qualify a referral, so counting it would void a legitimate referee who paid
 * another vertical by transfer.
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
            and(
                eq(subscriptions.userId, input.userId),
                ne(subscriptions.id, input.subscriptionId),
                countsForReferral()
            )
        )
        .limit(1);
    return { hadPriorSubscription: row !== undefined };
}

/**
 * P1's referral step (AC-8, AC-10). Runs inside `creditPayment`'s transaction,
 * after the payment turned `SUCCEEDED` and before commit.
 *
 * When the credited charge is the first of a PRINCIPAL subscription, or of an
 * agreement payer (`ACUERDO`, HOS-3429), and its payer has a `SIGNED_UP` referral, the referral moves to `QUALIFYING` with
 * `first_charge_payment_id` and `first_charge_at`. When the payer had a paid
 * subscription before this one, it moves to `VOIDED` (`PRIOR_SUBSCRIBER`)
 * instead, still recording the payment. A move to `QUALIFYING` also enqueues
 * the referrer's `FIRST_PAYMENT` progress mail (HOS-3103) in a nested
 * savepoint, so a failed enqueue never undoes the qualification. Anything else changes nothing, so a
 * replay is a no-op.
 *
 * Concurrency: the referral row is locked `FOR UPDATE` and the UPDATE is
 * guarded by `status = 'SIGNED_UP'`. That lock, not P1's subscription lock, is
 * what stops two first charges on two different subscriptions of the same
 * referee from both qualifying: the second waits for the first and then sees
 * the referral past `SIGNED_UP`.
 *
 * @param input - See {@link QualifyReferralOnCreditInput}
 * @returns The decision and the referral it was taken on
 */
export async function qualifyReferralOnCredit(
    input: QualifyReferralOnCreditInput
): Promise<QualifyReferralOnCreditResult> {
    qualifyInputSchema.parse(input);
    const { tx, subscription, charge } = input;
    if (
        !subscription?.userId ||
        (subscription.class !== 'PRINCIPAL' && subscription.class !== 'ACUERDO')
    )
        return { decision: { action: 'NONE', reason: 'NOT_PRINCIPAL' }, referralId: null };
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
        charge,
        referral: referral
            ? {
                  status: referral.status as ReferralStatus,
                  firstCharge: readReferralFirstCharge(referral)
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
            ...toReferralFirstChargeColumns(charge),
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
        { referralId: referral.id, charge, action: decision.action },
        'Referral first charge recorded'
    );
    if (!voided)
        await enqueueReferralProgressMailIsolated({
            db: tx,
            referralId: referral.id,
            referrerUserId: referral.referrerUserId,
            refereeUserId: referral.refereeUserId,
            kind: 'FIRST_PAYMENT'
        });
    return { decision, referralId: referral.id };
}

/** The production referral port `creditPayment` uses when none is injected. */
export const defaultReferralQualification: ReferralQualification = {
    qualifyOnCredit: qualifyReferralOnCredit
};

/**
 * How `creditPayment` (P1) runs the referral step (HOS-3057, review H1): in a
 * SAVEPOINT of the credit transaction, so on success it commits atomically with
 * the credit and on failure only the savepoint is rolled back, the error is
 * logged, and the credit still commits. A lost qualification is repaired by the
 * referral reconciliation step of the HOS-3060 sweep.
 *
 * Unwired, the port is the production one: a reward must never ride a lossy
 * channel (DEC-ARCH-009), so every caller of P1 qualifies the payer's referral,
 * not only the roots that remember to wire it.
 *
 * `isFirstCharge` is read by P1 under the subscription lock, before the payment
 * is credited. Two first charges on DIFFERENT subscriptions of one referee are
 * serialized by the referral row lock and the `status = 'SIGNED_UP'` guard.
 *
 * @param input.port - The injected port, if any
 * @returns `{ ok }`: whether the step succeeded
 */
export async function qualifyReferralIsolated(
    input: QualifyReferralOnCreditInput & { readonly port?: ReferralQualification }
): Promise<{ readonly ok: boolean }> {
    const { port, tx, ...step } = input;
    const qualification = port ?? defaultReferralQualification;
    return runIsolatedReferralStep({
        db: tx,
        step: 'QUALIFY_ON_CREDIT',
        context: { chargeSource: step.charge.source, chargeId: step.charge.id },
        run: (savepoint) => qualification.qualifyOnCredit({ ...step, tx: savepoint })
    });
}
