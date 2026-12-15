import type { Clock, CoverageChangedEvent } from '@repo/billing-verticals-contract';
import {
    addonInstances,
    and,
    billingOptions,
    buildEmailDedupKey,
    buildEventOccurrence,
    coveredPeriods,
    emailOutboxModel,
    eq,
    getDb,
    payments,
    plans,
    planVersions,
    promoRedemptionCharges,
    promoRedemptions,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import type { AddonFactListing } from '../addon/addon-fact-emit';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { emitBillingFact } from '../facts/billing-fact-sink';
import { resolvePlanDisplayName } from '../plan-display-name';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import {
    defaultReferralQualification,
    type ReferralQualification
} from '../referral/referral-qualification.service';
import { type CreditedAddonCharge, emitAddonChargeCredited } from './addon-charge-facts';
import { advanceCardNextChargeAt } from './card-next-charge-advance';
import { issueReceipt, readReceiptPayer } from './issue-receipt.js';
import {
    createPaymentReconciliationMarkPayments,
    creditedPaymentsFromLedger
} from './payment-ledger';
import type { CoverageNotices, PromoChargePolicy, PromoExhaustion } from './payment-ports';
import {
    unregisteredPromoChargePolicy,
    unregisteredPromoExhaustion,
    unwiredCoverageNotices
} from './payment-ports';
import { buildChargedReceiptSnapshot, takeReceiptSnapshot } from './receipt-snapshot.js';
import { rememberPayerEmail } from './remember-payer-email';

const logger = createLogger('credit-payment');
const PAYMENT_CREDITED_TEMPLATE = 'billing.payment-credited';
const COVERAGE_DUPLICATE_CONSTRAINT = 'uq_covered_period_open_subscription_period';

export interface CreditPaymentPorts {
    readonly clock: Clock;
    readonly promoCharges?: PromoChargePolicy;
    readonly promoExhaustion?: PromoExhaustion;
    readonly coverageNotices?: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
    /** HOS-1883: derives a `LISTING` one-time add-on's vertical for `addon_charge_succeeded`. */
    readonly listing?: AddonFactListing;
    /**
     * HOS-3057: the referral step run in this transaction before commit. Unwired, the
     * production one: a reward must never ride a lossy channel (DEC-ARCH-009), so every
     * caller of P1 qualifies the payer's referral, not only the roots that remember to wire it.
     */
    readonly referralQualification?: ReferralQualification;
    readonly beforeCommit?: () => Promise<void>;
    readonly markPayments?: import('../reconciliation/reconciliation-mark-payments.port').ReconciliationMarkPayments;
    readonly beforeOptimisticUpdate?: (input: { readonly paymentId: string }) => Promise<void>;
    readonly onOptimisticUpdateMiss?: (input: { readonly paymentId: string }) => Promise<void>;
}

export interface CreditPaymentResult {
    readonly outcome: 'CREDITED' | 'ALREADY_CREDITED' | 'NOT_PENDING';
    readonly coverage: 'WRITTEN' | 'DUPLICATE_MARKED' | 'NOT_APPLICABLE';
}

interface PostCommitEffects {
    readonly coverageEvent?: CoverageChangedEvent;
    readonly chargeFact?: import('../facts/billing-fact-sink').BillingFact;
    readonly addonCharge?: CreditedAddonCharge;
    readonly exhaustedPromos: readonly {
        readonly subscriptionId: string;
        readonly redemptionId: string;
    }[];
}

/** P1: optimistically credits a pending payment and commits its ledger effects atomically. */
export async function creditPayment(
    input: { readonly paymentId: string; readonly chargeCreatedAt: Date },
    ports: CreditPaymentPorts
): Promise<CreditPaymentResult> {
    const effects = await getDb().transaction(
        async (tx): Promise<{ result: CreditPaymentResult; after: PostCommitEffects }> => {
            for (let attempt = 0; attempt < 3; attempt++) {
                const [payment] = await tx
                    .select()
                    .from(payments)
                    .where(eq(payments.id, input.paymentId))
                    .limit(1);
                if (!payment)
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Payment not found',
                        undefined,
                        'PAYMENT_NOT_FOUND'
                    );
                if (payment.status === 'SUCCEEDED')
                    return {
                        result: { outcome: 'ALREADY_CREDITED', coverage: 'NOT_APPLICABLE' },
                        after: { exhaustedPromos: [] }
                    };
                if (payment.status !== 'PENDING')
                    return {
                        result: { outcome: 'NOT_PENDING', coverage: 'NOT_APPLICABLE' },
                        after: { exhaustedPromos: [] }
                    };

                // Lock order (HOS-2223): subscription row FIRST, then the payment row. The
                // payment above was read without a lock; the optimistic UPDATE below takes
                // its lock and revalidates `status = 'PENDING'` and `version`, so nothing read
                // before this lock is trusted. S19 (`reactivateSuspended` →
                // `retainPaymentForSuccession`) and S1 (`readLockedSuccessorWindowPredecessor`)
                // take the subscription before any payment too; locking the payment first
                // here would deadlock against S19 on the same charge. Held until commit, so S1
                // never persists a window decided on "no credited charge" while this credit is
                // in flight.
                const subscription = payment.subscriptionId
                    ? (
                          await tx
                              .select()
                              .from(subscriptions)
                              .where(eq(subscriptions.id, payment.subscriptionId))
                              .limit(1)
                              .for('update')
                      )[0]
                    : undefined;
                // HOS-1883 T-1: a COMPLEMENTO's first charge uses the same ledger read. It stays
                // here, under the subscription lock and before this payment is credited: after
                // commit the read would always see this payment, and two concurrent credits could
                // both claim to be the first.
                const firstPayment =
                    subscription?.class === 'PRINCIPAL' || subscription?.class === 'COMPLEMENTO'
                        ? !(await creditedPaymentsFromLedger.hasCreditedPayment({
                              subscriptionId: subscription.id,
                              tx
                          }))
                        : false;
                await ports.beforeOptimisticUpdate?.({ paymentId: payment.id });
                const [credited] = await tx
                    .update(payments)
                    .set({
                        status: 'SUCCEEDED',
                        // HOS-2352: this writer records the promo ledger below, in the
                        // same transaction, so the payment's promo history is known.
                        promoChargesRecorded: true,
                        version: payment.version + 1,
                        updatedAt: ports.clock.now()
                    })
                    .where(
                        and(
                            eq(payments.id, payment.id),
                            eq(payments.status, 'PENDING'),
                            eq(payments.version, payment.version)
                        )
                    )
                    .returning();
                if (!credited) {
                    await ports.onOptimisticUpdateMiss?.({ paymentId: payment.id });
                    const [latest] = await tx
                        .select({ status: payments.status })
                        .from(payments)
                        .where(eq(payments.id, payment.id))
                        .limit(1);
                    if (latest?.status === 'SUCCEEDED')
                        return {
                            result: { outcome: 'ALREADY_CREDITED', coverage: 'NOT_APPLICABLE' },
                            after: { exhaustedPromos: [] }
                        };
                    continue;
                }

                let payerUserId: string | null = null;
                if (payment.addonInstanceId) {
                    const [instance] = await tx
                        .select({ ownerId: addonInstances.ownerId })
                        .from(addonInstances)
                        .where(eq(addonInstances.id, payment.addonInstanceId))
                        .limit(1);
                    payerUserId = instance?.ownerId ?? null;
                } else if (subscription?.class !== 'LAPIDA') {
                    payerUserId = subscription?.userId ?? null;
                }
                const { payer, deliverable } = await readReceiptPayer({ tx, userId: payerUserId });

                // HOS-2616: an approved charge teaches the account its declared payer email.
                // Same transaction as the credit; never reads it back as a confirmed identity.
                await rememberPayerEmail({ tx, subscription });

                let coverage: CreditPaymentResult['coverage'] = 'NOT_APPLICABLE';
                const exhaustedPromos: { subscriptionId: string; redemptionId: string }[] = [];
                let promoApplied = false;
                if (subscription && subscription.class !== 'LAPIDA') {
                    try {
                        await tx.transaction(async (savepoint) => {
                            await savepoint.insert(coveredPeriods).values({
                                subscriptionId: subscription.id,
                                periodStart: input.chargeCreatedAt,
                                paymentId: payment.id,
                                creditedAt: ports.clock.now()
                            });
                        });
                        coverage = 'WRITTEN';
                    } catch (error) {
                        const cause = extractPostgresErrorCause(error);
                        if (
                            cause?.code !== '23505' ||
                            cause.constraint !== COVERAGE_DUPLICATE_CONSTRAINT
                        )
                            throw error;
                        await openReconciliationMark(
                            {
                                subject: { kind: 'SUBSCRIPTION', subscriptionId: subscription.id },
                                reason: 'COBRO_DUPLICADO',
                                payment: { source: 'PAYMENT', id: payment.id },
                                actor: { type: 'provider' },
                                correlationId: payment.id,
                                tx
                            },
                            {
                                markPayments:
                                    ports.markPayments ??
                                    createPaymentReconciliationMarkPayments(ports.clock)
                            }
                        );
                        coverage = 'DUPLICATE_MARKED';
                    }
                    if (coverage === 'WRITTEN')
                        await advanceCardNextChargeAt({
                            tx,
                            subscription,
                            chargeCreatedAt: input.chargeCreatedAt,
                            now: ports.clock.now()
                        });

                    const redemptions = await tx
                        .select({
                            id: promoRedemptions.id,
                            remainingCharges: promoRedemptions.remainingCharges
                        })
                        .from(promoRedemptions)
                        .where(
                            and(
                                eq(promoRedemptions.subscriptionId, subscription.id),
                                sql`${promoRedemptions.remainingCharges} > 0`
                            )
                        );
                    for (const redemption of redemptions) {
                        const discounted = await (
                            ports.promoCharges ?? unregisteredPromoChargePolicy
                        ).chargedWithDiscount({
                            subscriptionId: subscription.id,
                            redemptionId: redemption.id,
                            amountMinor: payment.amount,
                            currency: payment.currency,
                            chargeCreatedAt: input.chargeCreatedAt,
                            tx
                        });
                        if (!discounted) continue;
                        promoApplied = true;
                        const [remaining] = await tx
                            .update(promoRedemptions)
                            .set({
                                remainingCharges: sql`${promoRedemptions.remainingCharges} - 1`
                            })
                            .where(
                                and(
                                    eq(promoRedemptions.id, redemption.id),
                                    sql`${promoRedemptions.remainingCharges} > 0`
                                )
                            )
                            .returning({ remainingCharges: promoRedemptions.remainingCharges });
                        // HOS-2352: the per-charge ledger row, written with the decrement so
                        // the reconciliation can rebuild the counter at any past charge.
                        if (remaining)
                            await tx
                                .insert(promoRedemptionCharges)
                                .values({
                                    redemptionId: redemption.id,
                                    paymentId: payment.id,
                                    chargeCreatedAt: input.chargeCreatedAt
                                })
                                .onConflictDoNothing({
                                    target: [
                                        promoRedemptionCharges.redemptionId,
                                        promoRedemptionCharges.paymentId
                                    ]
                                });
                        if (remaining?.remainingCharges === 0)
                            exhaustedPromos.push({
                                subscriptionId: subscription.id,
                                redemptionId: redemption.id
                            });
                    }
                }
                // HOS-2687: the receipt is issued AFTER the covered period and the promo
                // ledger rows, so its snapshot can read which promos this charge spent.
                const snapshot = await takeReceiptSnapshot({
                    tx,
                    context: { paymentId: payment.id },
                    build: (savepoint) =>
                        buildChargedReceiptSnapshot({
                            tx: savepoint,
                            payment,
                            subscription,
                            chargeCreatedAt: input.chargeCreatedAt,
                            coverageWritten: coverage === 'WRITTEN'
                        })
                });
                const receipt = await issueReceipt({
                    tx,
                    source: { kind: 'PAYMENT', paymentId: payment.id },
                    payer,
                    issuedAt: ports.clock.now(),
                    snapshot
                });
                if (deliverable && payer && payerUserId) {
                    const dedupKey = buildEmailDedupKey({
                        recipient: payerUserId,
                        template: PAYMENT_CREDITED_TEMPLATE,
                        occurrence: buildEventOccurrence({ eventId: payment.id })
                    });
                    const planRow =
                        !payment.addonInstanceId && subscription?.planVersionId
                            ? (
                                  await tx
                                      .select({ slug: plans.slug, name: plans.name })
                                      .from(planVersions)
                                      .innerJoin(plans, eq(plans.id, planVersions.planId))
                                      .where(eq(planVersions.id, subscription.planVersionId))
                                      .limit(1)
                              )[0]
                            : undefined;
                    const payload = payment.addonInstanceId
                        ? {
                              paymentId: payment.id,
                              addonInstanceId: payment.addonInstanceId,
                              amountMinor: payment.amount,
                              currency: payment.currency,
                              receiptId: receipt.receiptId,
                              receiptNumber: receipt.receiptNumber
                          }
                        : {
                              paymentId: payment.id,
                              subscriptionId: subscription?.id ?? null,
                              planName: planRow
                                  ? await resolvePlanDisplayName({
                                        vertical: subscription?.vertical,
                                        plan: planRow
                                    })
                                  : null,
                              amountMinor: payment.amount,
                              currency: payment.currency,
                              receiptId: receipt.receiptId,
                              receiptNumber: receipt.receiptNumber
                          };
                    await emailOutboxModel.enqueue(
                        {
                            recipientUserId: payerUserId,
                            recipientEmail: payer.email,
                            template: PAYMENT_CREDITED_TEMPLATE,
                            payload,
                            dedupKey
                        },
                        tx
                    );
                } else {
                    logger.info(
                        { paymentId: payment.id, receiptId: receipt.receiptId },
                        'Receipt issued without a deliverable payer email'
                    );
                }
                const vertical = subscription?.vertical
                    ? VerticalEnumSchema.safeParse(subscription.vertical)
                    : undefined;
                const coverageEvent =
                    firstPayment &&
                    subscription?.class === 'PRINCIPAL' &&
                    subscription.userId &&
                    vertical?.success
                        ? {
                              userId: subscription.userId,
                              vertical: vertical.data,
                              sourceType: 'SUBSCRIPTION' as const,
                              change: 'CHANGED' as const
                          }
                        : undefined;
                const [billingOption] = subscription?.billingOptionId
                    ? await tx
                          .select({ cycle: billingOptions.cycle })
                          .from(billingOptions)
                          .where(eq(billingOptions.id, subscription.billingOptionId))
                          .limit(1)
                    : [];
                const chargeFact =
                    payment.addonInstanceId === null &&
                    subscription?.class === 'PRINCIPAL' &&
                    subscription.userId &&
                    vertical?.success &&
                    subscription.planVersionId &&
                    subscription.billingOptionId &&
                    billingOption
                        ? {
                              kind: 'CHARGE_CREDITED' as const,
                              userId: subscription.userId,
                              vertical: vertical.data,
                              subscriptionId: subscription.id,
                              subscriptionClass: 'PRINCIPAL' as const,
                              actorKind: 'SYSTEM' as const,
                              occurredAt: payment.factAt,
                              paymentId: payment.id,
                              amountMinor: payment.amount,
                              currency: payment.currency as 'ARS',
                              isFirstCharge: firstPayment,
                              cycle: billingOption.cycle as
                                  | 'monthly'
                                  | 'quarterly'
                                  | 'semiannual'
                                  | 'annual',
                              planVersionId: subscription.planVersionId,
                              promoApplied
                          }
                        : undefined;
                const addonSource = payment.addonInstanceId
                    ? { instanceId: payment.addonInstanceId }
                    : subscription?.class === 'COMPLEMENTO'
                      ? { complementSubscriptionId: subscription.id }
                      : undefined;
                const addonCharge: CreditedAddonCharge | undefined = addonSource
                    ? {
                          source: addonSource,
                          paymentId: payment.id,
                          amountMinor: payment.amount,
                          currency: payment.currency,
                          occurredAt: payment.factAt,
                          ...('complementSubscriptionId' in addonSource
                              ? { isFirstCharge: firstPayment, promoApplied }
                              : {})
                      }
                    : undefined;
                // HOS-3057 (AC-8, AC-10): under the subscription lock, with `firstPayment` read
                // before this payment was credited, so two concurrent credits never both qualify.
                await (ports.referralQualification ?? defaultReferralQualification).qualifyOnCredit(
                    {
                        tx,
                        paymentId: payment.id,
                        subscription,
                        isFirstCharge: firstPayment,
                        creditedAt: ports.clock.now()
                    }
                );
                await ports.beforeCommit?.();
                return {
                    result: { outcome: 'CREDITED', coverage },
                    after: { coverageEvent, chargeFact, addonCharge, exhaustedPromos }
                };
            }
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Payment credit lost repeated optimistic races',
                undefined,
                'PAYMENT_CREDIT_RACE_EXHAUSTED'
            );
        }
    );

    if (effects.after.chargeFact) {
        emitBillingFact({ sink: ports.billingFacts, fact: effects.after.chargeFact });
    }
    if (effects.after.coverageEvent) {
        try {
            await (ports.coverageNotices ?? unwiredCoverageNotices).emitCoverageChanged(
                effects.after.coverageEvent
            );
        } catch (error) {
            logger.error(
                { paymentId: input.paymentId, error },
                'Coverage changed notice failed after payment commit'
            );
        }
    }
    for (const promo of effects.after.exhaustedPromos) {
        try {
            await (ports.promoExhaustion ?? unregisteredPromoExhaustion).runS30(promo);
        } catch (error) {
            logger.error({ ...promo, error }, 'S30 failed after payment commit');
        }
    }
    // HOS-1883: analytics goes after access (coverage) and the promo exhaustion, never before.
    if (effects.after.addonCharge)
        await emitAddonChargeCredited({
            charge: effects.after.addonCharge,
            billingFacts: ports.billingFacts,
            listing: ports.listing
        });
    return effects.result;
}
