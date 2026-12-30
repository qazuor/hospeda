import type { Clock } from '@repo/billing-verticals-contract';
import { and, domainEventModel, eq, getDb, manualPaymentModel, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode, type VerticalValue } from '@repo/schemas';
import { emitAgreementCoverageChanges } from '../agreement/emit-agreement-coverage-changes';
import {
    claimLateAgreementPeriod,
    previewLateAgreementPeriod,
    reactivateLateAgreementChildren
} from '../agreement/register-late-agreement-installment';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { issueReceipt, readReceiptPayer } from '../payment/issue-receipt';
import type { CoverageNotices } from '../payment/payment-ports';
import { unwiredCoverageNotices } from '../payment/payment-ports';
import { buildManualReceiptSnapshot, takeReceiptSnapshot } from '../payment/receipt-snapshot';
import { resumeComplementsS33 } from './complement-resume-s33';
import {
    checkLateManualPayment,
    type LateManualPaymentInput,
    lateConditionsInput,
    lateManualPaymentInputSchema,
    reject
} from './late-manual-payment-check';
import {
    type LateAgreementReturnLine,
    type LateManualPaymentPresence,
    type LateManualPaymentReturnPorts,
    readLateAgreementReturnLines,
    readLateManualPaymentReturn
} from './late-manual-payment-return-facts';
import type { S7SideEffects } from './late-manual-payment-return-plan';
import { checkLatePaymentConditions } from './late-payment-conditions';
import {
    claimManualPaymentPeriod,
    type ManualPaymentPeriodCase,
    previewManualPaymentPeriod
} from './manual-payment-reimputation';
import type { ReactivateSuspendedPorts } from './reactivate-suspended.service';
import {
    cancelInheritedTouristVipAfterCommit,
    emitAddedAfterCommit
} from './reactivate-suspended-after-commit';
import { applyOverdueScheduledChangeOnReturn } from './scheduled-change-on-return';
import {
    type ScheduledChangeApplier,
    unimplementedScheduledChangeApplier
} from './subscription-billing-ports';
import { retainPaymentForSuccession } from './succession-retained-payment';

const logger = createLogger('register-late-manual-payment');

export type { RegisterLateManualPaymentRejection } from '@repo/schemas';
/**
 * Stable reasons returned by MP4. The tuple and its type live in `@repo/schemas`
 * (single source of truth) and are re-exported here so existing consumers keep
 * importing them from `@repo/service-core`.
 */
export { REGISTER_LATE_MANUAL_PAYMENT_REJECTIONS } from '@repo/schemas';

/** Optional post-commit integrations for the S7 return. */
export interface RegisterLateManualPaymentPorts {
    readonly clock: Clock;
    readonly coverageNotices?: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
    readonly scheduledChangeApplier?: ScheduledChangeApplier;
    readonly complementPorts?: Omit<
        ReactivateSuspendedPorts,
        'clock' | 'coverageNotices' | 'billingFacts' | 'scheduledChangeApplier'
    >;
}

/** The MP4 confirmation (B13a fila 10-bis, HOS-1640). */
export interface LateManualPaymentRegistrationPreview {
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
    /** The installment's own period start. */
    readonly periodStart: Date;
    /** The period the payment moves to when reimputed, or null. */
    readonly reimputedPeriodStart: Date | null;
    readonly nextChargeAt: Date;
    readonly effect: 'S7' | 'S19';
    /** Which of the three period answers applies. */
    readonly periodCase: ManualPaymentPeriodCase;
    /** True when the next installment is already due at the preview instant. */
    readonly nextChargeOverdue: boolean;
    readonly vertical: string | null;
    /** What comes back per vertical; null under S19 (the succession close decides). */
    readonly presence: LateManualPaymentPresence | null;
    /** The other three S7 effects; null under S19. */
    readonly s7Effects: S7SideEffects | null;
}

/** The MP4 confirmation of an agreement payer: one entry per line (AC-12.27). */
export interface LateAgreementPaymentRegistrationPreview {
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
    /** The installment's own period start. */
    readonly periodStart: Date;
    /** Always this instant: a late payment of an agreement is re-dated (AC-12.51). */
    readonly reimputedPeriodStart: Date;
    readonly nextChargeAt: Date;
    readonly effect: 'S7';
    readonly periodCase: 'REIMPUTED';
    readonly nextChargeOverdue: false;
    readonly lines: readonly LateAgreementReturnLine[];
}

/** The MP4 preview of either kind of subscription; `lines` tells them apart. */
export type LateManualPaymentPreview =
    | LateManualPaymentRegistrationPreview
    | LateAgreementPaymentRegistrationPreview;

/**
 * Read-only MP4 preview with the registration's business rejections and injected clock.
 * It runs MP4's own checks and period choice, then reads what the S7 return would
 * bring back through the same selectors the real path uses (HOS-1640).
 */
export async function previewLateManualPaymentRegistration(
    input: LateManualPaymentInput,
    ports: Pick<RegisterLateManualPaymentPorts, 'clock'> & {
        readonly returnPorts?: LateManualPaymentReturnPorts;
    }
): Promise<LateManualPaymentPreview> {
    const parsed = lateManualPaymentInputSchema.parse(input);
    const now = ports.clock.now();
    return getDb().transaction(async (tx) => {
        const checked = await checkLateManualPayment({ ...parsed, actor: input.actor }, tx, false);
        const conditions = await checkLatePaymentConditions(lateConditionsInput(checked, tx));
        if (!('retainedForS19' in conditions) && !conditions.ok)
            reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_CONDITION_FAILED');
        const returnPorts = ports.returnPorts ?? {};
        if (checked.subscription.class === 'ACUERDO') {
            const { agreementVersionId } = checked.subscription;
            if (!agreementVersionId) throw new Error('Agreement payer has no version');
            const agreementPeriod = await previewLateAgreementPeriod({
                tx,
                payer: checked.subscription,
                originalPeriodStart: checked.installment.periodStart,
                now
            });
            return {
                subscriptionId: checked.subscription.id,
                manualPaymentId: checked.installment.id,
                periodStart: checked.installment.periodStart,
                reimputedPeriodStart: agreementPeriod.periodStart,
                nextChargeAt: agreementPeriod.nextChargeAt,
                effect: 'S7' as const,
                periodCase: 'REIMPUTED' as const,
                nextChargeOverdue: false as const,
                lines: await readLateAgreementReturnLines({
                    tx,
                    payerSubscriptionId: checked.subscription.id,
                    agreementVersionId,
                    ports: returnPorts
                })
            };
        }
        const effect = 'retainedForS19' in conditions ? 'S19' : 'S7';
        const period = await previewManualPaymentPeriod({
            tx,
            subscriptionId: checked.subscription.id,
            originalPeriodStart: checked.installment.periodStart,
            everyMonths: checked.everyMonths,
            now,
            ...(effect === 'S19' ? { periodAt: checked.installment.periodStart } : {})
        });
        const subject = {
            id: checked.subscription.id,
            userId: checked.subscription.userId,
            vertical: checked.subscription.vertical,
            planVersionId: checked.subscription.planVersionId
        };
        const returned =
            effect === 'S7'
                ? await readLateManualPaymentReturn({ tx, subject, now, ports: returnPorts })
                : null;
        return {
            subscriptionId: checked.subscription.id,
            manualPaymentId: checked.installment.id,
            periodStart: checked.installment.periodStart,
            reimputedPeriodStart: period.reimputedFrom ? period.periodStart : null,
            nextChargeAt: period.nextChargeAt,
            effect,
            periodCase: period.periodCase,
            nextChargeOverdue: period.nextChargeAt.getTime() <= now.getTime(),
            vertical: checked.subscription.vertical,
            presence: returned?.presence ?? null,
            s7Effects: returned?.s7Effects ?? null
        };
    });
}

/** MP4 registers a late installment and reactivates S7 or retains it for S19 atomically. */
export async function registerLateManualPayment(
    input: LateManualPaymentInput,
    ports: RegisterLateManualPaymentPorts
): Promise<{
    readonly effect: 'S7' | 'S19';
    readonly nextChargeAt: Date;
    readonly periodStart: Date;
    readonly reimputedFrom: Date | null;
    readonly receiptId: string | null;
}> {
    const parsed = lateManualPaymentInputSchema.parse(input);
    const now = ports.clock.now();
    const committed = await getDb().transaction(async (tx) => {
        const checked = await checkLateManualPayment({ ...parsed, actor: input.actor }, tx, true);
        const { subscription, installment, everyMonths } = checked;
        const conditions = await checkLatePaymentConditions(lateConditionsInput(checked, tx));
        const retainedForS19 = 'retainedForS19' in conditions;
        if (!retainedForS19 && !conditions.ok)
            reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_CONDITION_FAILED');
        // S19 has no reactivation instant: it pays the original period, as MP1 does.
        // Both destinations claim C5 through the same SAVEPOINT and conflict fallback.
        // An agreement always re-dates to this instant and has no fallback.
        const isAgreement = subscription.class === 'ACUERDO';
        const period = isAgreement
            ? await claimLateAgreementPeriod({
                  tx,
                  payer: subscription,
                  manualPaymentId: installment.id,
                  originalPeriodStart: installment.periodStart,
                  now
              })
            : await claimManualPaymentPeriod({
                  tx,
                  subscriptionId: subscription.id,
                  manualPaymentId: installment.id,
                  originalPeriodStart: installment.periodStart,
                  everyMonths,
                  now,
                  ...(retainedForS19 ? { periodAt: installment.periodStart } : {})
              });
        const registered = await manualPaymentModel.markRegisteredFromDeclaredUnpaid({
            manualPaymentId: installment.id,
            registeredBy: input.actor.id,
            registeredAt: now,
            proofRef: parsed.proofRef,
            ...(period.reimputedFrom ? { periodStart: period.periodStart } : {}),
            tx
        });
        if (!registered) reject(ServiceErrorCode.ALREADY_EXISTS, 'LOST_RACE');
        if (period.reimputedFrom)
            await domainEventModel.insert({
                eventType: 'manual_payment.reimputed',
                entityType: 'manual_payment',
                entityId: installment.id,
                actorType: 'admin',
                actorId: input.actor.id,
                correlationId: crypto.randomUUID(),
                changes: [
                    {
                        field: 'manual_payment.period_start',
                        old: period.reimputedFrom.toISOString(),
                        new: period.periodStart.toISOString()
                    }
                ],
                occurredAt: now,
                tx
            });
        const { payer } = await readReceiptPayer({ tx, userId: subscription.userId });
        // HOS-2687: priced at the installment's ORIGINAL period (what was owed), covering
        // the period actually claimed (re-imputed or not).
        const snapshot = await takeReceiptSnapshot({
            tx,
            context: { manualPaymentId: installment.id },
            build: (savepoint) =>
                buildManualReceiptSnapshot({
                    tx: savepoint,
                    subscription,
                    priceAt: installment.periodStart,
                    periodStart: period.periodStart
                })
        });
        const receipt = await issueReceipt({
            tx,
            source: { kind: 'MANUAL_PAYMENT', manualPaymentId: installment.id },
            payer,
            issuedAt: now,
            snapshot
        });
        if ('retainedForS19' in conditions) {
            await retainPaymentForSuccession({
                subscriptionId: subscription.id,
                payment: { source: 'MANUAL_PAYMENT', id: installment.id },
                unpaidSince: subscription.graceStartedAt ?? now,
                now,
                tx
            });
            await tx
                .update(subscriptions)
                .set({ nextChargeAt: period.nextChargeAt, updatedAt: now })
                .where(
                    and(
                        eq(subscriptions.id, subscription.id),
                        eq(subscriptions.status, 'SUSPENDED')
                    )
                );
            return {
                subscription,
                result: {
                    effect: 'S19' as const,
                    nextChargeAt: period.nextChargeAt,
                    periodStart: period.periodStart,
                    reimputedFrom: period.reimputedFrom,
                    receiptId: receipt.receiptId
                }
            };
        }
        const [updated] = await tx
            .update(subscriptions)
            .set({
                status: 'ACTIVE',
                nextChargeAt: period.nextChargeAt,
                graceStartedAt: null,
                graceEndsAt: null,
                updatedAt: now
            })
            .where(
                and(eq(subscriptions.id, subscription.id), eq(subscriptions.status, 'SUSPENDED'))
            )
            .returning({ id: subscriptions.id });
        if (!updated) reject(ServiceErrorCode.ALREADY_EXISTS, 'LOST_RACE');
        // A payer has no plan of its own, so no scheduled change; its children come back.
        let agreementVerticals: readonly VerticalValue[] | undefined;
        if (isAgreement)
            agreementVerticals = await reactivateLateAgreementChildren({
                tx,
                payerSubscriptionId: subscription.id,
                now
            });
        else
            await applyOverdueScheduledChangeOnReturn(
                { subscriptionId: subscription.id, now, tx },
                {
                    scheduledChangeApplier:
                        ports.scheduledChangeApplier ?? unimplementedScheduledChangeApplier
                }
            );
        return {
            subscription,
            agreementVerticals,
            result: {
                effect: 'S7' as const,
                nextChargeAt: period.nextChargeAt,
                periodStart: period.periodStart,
                reimputedFrom: period.reimputedFrom,
                receiptId: receipt.receiptId
            }
        };
    });
    logger.info(
        {
            subscriptionId: committed.subscription.id,
            manualPaymentId: parsed.manualPaymentId,
            effect: committed.result.effect,
            reimputedFrom: committed.result.reimputedFrom?.toISOString() ?? null,
            periodStart: committed.result.periodStart.toISOString()
        },
        'Late manual payment registered'
    );
    // A payer has no add-ons nor a vertical: one notice per child, and nothing else (D20).
    if (committed.agreementVerticals) {
        if (committed.subscription.userId)
            await emitAgreementCoverageChanges(
                {
                    userId: committed.subscription.userId,
                    verticals: committed.agreementVerticals
                },
                ports.coverageNotices ?? unwiredCoverageNotices
            );
    } else if (committed.result.effect === 'S7') {
        await emitAddedAfterCommit({
            subscriptionId: committed.subscription.id,
            userId: committed.subscription.userId,
            vertical: committed.subscription.vertical,
            coverageNotices: ports.coverageNotices ?? unwiredCoverageNotices
        });
        if (ports.complementPorts) {
            const postCommitPorts = {
                ...ports.complementPorts,
                clock: ports.clock,
                coverageNotices: ports.coverageNotices,
                billingFacts: ports.billingFacts
            };
            await cancelInheritedTouristVipAfterCommit({
                subscriptionId: committed.subscription.id,
                userId: committed.subscription.userId,
                ports: postCommitPorts
            });
            if (ports.complementPorts.complements)
                try {
                    await resumeComplementsS33(
                        {
                            principalSubscriptionId: committed.subscription.id,
                            trigger: 'PRINCIPAL_ACTIVE'
                        },
                        {
                            provider: ports.complementPorts.provider,
                            clock: ports.clock,
                            policy: ports.complementPorts.complements
                        }
                    );
                } catch (error) {
                    logger.error(
                        { subscriptionId: committed.subscription.id, error },
                        'S33 failed after MP4 commit'
                    );
                }
        }
    }
    return committed.result;
}
