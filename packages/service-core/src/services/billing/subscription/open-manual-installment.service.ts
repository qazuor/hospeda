import type { Clock, VerticalsForBilling } from '@repo/billing-verticals-contract';
import { eq, getDb, manualPaymentModel, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import { installmentTerm } from '../agreement/manual-agreement-calendar';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition';
import { isAgreementChild, readAgreementFactLines } from '../facts/agreement-facts';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { emitBillingFact } from '../facts/billing-fact-sink';
import { creditedPaymentsFromLedger } from '../payment/payment-ledger';
import { enterManualGraceInTx } from './manual-grace-entry';
import { enqueueManualInstallmentOpenedNotice } from './manual-installment-opened-notice';
import {
    enqueueManualInstallmentUnpaidNotice,
    type ManualInstallmentNoticeRecipients
} from './manual-installment-unpaid-notice';
import { applyOverdueScheduledChangeOnReturn } from './scheduled-change-on-return';
import {
    type ScheduledChangeApplier,
    unimplementedScheduledChangeApplier
} from './subscription-billing-ports';

const logger = createLogger('open-manual-installment');
const inputSchema = z.strictObject({ pageSize: z.number().int().positive().max(1000) });
const DAY_MS = 86_400_000;

/** Dependencies of the due manual installment clock. */
export interface OpenDueManualInstallmentsPorts {
    readonly clock: Clock;
    readonly planPolicy?: VerticalsForBilling['planPolicy'];
    readonly billingFacts?: BillingFactSink;
    readonly recipients?: ManualInstallmentNoticeRecipients;
    readonly scheduledChangeApplier?: ScheduledChangeApplier;
}

/** Payable days of an agreement installment, the opening day included (D29). */
const AGREEMENT_PAYABLE_DAYS = 10;

/** A subscription with installments of its own: an agreement child has none, its payer does. */
function holdsInstallments(row: { readonly class: string; readonly paymentMethod: string | null }) {
    return (row.class === 'PRINCIPAL' || row.class === 'ACUERDO') && row.paymentMethod === 'MANUAL';
}

/** The grace days of the plan of a subscription; an agreement payer has no plan and reads none. */
async function readPlanGraceDays(
    candidate: { readonly planVersionId: string | null },
    ports: Pick<OpenDueManualInstallmentsPorts, 'planPolicy'>
): Promise<number> {
    if (!ports.planPolicy)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Plan policy is not registered for grace entry',
            undefined,
            'PLAN_POLICY_NOT_REGISTERED'
        );
    if (!candidate.planVersionId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Principal subscription has no plan version for grace policy',
            undefined,
            'SUBSCRIPTION_PLAN_VERSION_MISSING'
        );
    const { graceDays } = await ports.planPolicy({ planVersionId: candidate.planVersionId });
    return graceDays;
}

/**
 * Opens each due manual installment in its own transaction and applies manual S4. An agreement
 * payer (HOS-3394) takes no plan and no scheduled change: its term is the ten payable days of the
 * agreement calendar, and its children follow it into grace.
 * Without B8b's S38 applier, a due scheduled change fails closed in its own
 * transaction and increments `errors`; other candidates continue.
 */
export async function openDueManualInstallments(
    input: { readonly pageSize: number },
    ports: OpenDueManualInstallmentsPorts
): Promise<{ opened: number; alreadyOpen: number; skipped: number; errors: number }> {
    const { pageSize } = inputSchema.parse(input);
    const now = ports.clock.now();
    const candidates = await manualPaymentModel.findDueManualSubscriptions({
        now,
        limit: pageSize
    });
    const summary = { opened: 0, alreadyOpen: 0, skipped: 0, errors: 0 };
    for (const candidate of candidates) {
        try {
            const isAgreement = candidate.class === 'ACUERDO';
            const graceDays = isAgreement
                ? AGREEMENT_PAYABLE_DAYS
                : await readPlanGraceDays(candidate, ports);
            const graceEndsAt = isAgreement
                ? installmentTerm({ openedAt: now }).suspendsAt
                : new Date(now.getTime() + graceDays * DAY_MS);
            const result = await getDb().transaction(async (tx) => {
                const [row] = await tx
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.id, candidate.id))
                    .for('update');
                if (
                    !row ||
                    row.status !== 'ACTIVE' ||
                    !holdsInstallments(row) ||
                    !row.nextChargeAt ||
                    row.nextChargeAt > now
                )
                    return { outcome: 'SKIPPED' as const };
                // An agreement changes by version, never by a scheduled change of its payer.
                const scheduledChange = isAgreement
                    ? { called: false }
                    : await applyOverdueScheduledChangeOnReturn(
                          { subscriptionId: row.id, now, tx },
                          {
                              scheduledChangeApplier:
                                  ports.scheduledChangeApplier ??
                                  unimplementedScheduledChangeApplier
                          }
                      );
                const [current] = scheduledChange.called
                    ? await tx.select().from(subscriptions).where(eq(subscriptions.id, row.id))
                    : [row];
                if (
                    !current ||
                    current.status !== 'ACTIVE' ||
                    !holdsInstallments(current) ||
                    !current.nextChargeAt ||
                    current.nextChargeAt > now
                )
                    return { outcome: 'SKIPPED' as const };
                const periodStart = current.nextChargeAt;
                if (
                    await manualPaymentModel.hasInstallmentForPeriod({
                        subscriptionId: row.id,
                        periodStart,
                        tx
                    })
                )
                    return { outcome: 'ALREADY_OPEN' as const };
                const manualPayment = await manualPaymentModel.insertAwaitingInstallment({
                    subscriptionId: row.id,
                    periodStart,
                    tx
                });
                const credited = await creditedPaymentsFromLedger.hasCreditedPayment({
                    subscriptionId: row.id,
                    tx
                });
                const enteredGrace = credited
                    ? await enterManualGraceInTx({ tx, subscriptionId: row.id, now, graceEndsAt })
                    : false;
                if (enteredGrace && isAgreement)
                    await propagatePayerTransition({
                        tx,
                        payerSubscriptionId: row.id,
                        payerPreviousStatus: 'ACTIVE',
                        transition: { kind: 'GRACE_ENTERED', graceStartedAt: now, graceEndsAt },
                        now,
                        onMismatch: 'MARK'
                    });
                if (!credited)
                    logger.error(
                        { subscriptionId: row.id },
                        'Manual installment opened without credited payment'
                    );
                await enqueueManualInstallmentUnpaidNotice(
                    {
                        tx,
                        manualPaymentId: manualPayment.id,
                        subscriptionId: row.id,
                        ...(isAgreement
                            ? { agreementDueAt: graceEndsAt }
                            : { vertical: row.vertical ?? '' }),
                        periodStart,
                        openedAt: now,
                        firstInstallment: false
                    },
                    { recipients: ports.recipients }
                );
                if (enteredGrace)
                    await enqueueManualInstallmentOpenedNotice({
                        tx,
                        subscription: current,
                        manualPaymentId: manualPayment.id,
                        periodStart,
                        dueAt: graceEndsAt,
                        firstInstallment: false
                    });
                return {
                    outcome: 'OPENED' as const,
                    row,
                    enteredGrace,
                    agreementLines:
                        enteredGrace && isAgreement
                            ? await readAgreementFactLines({ tx, payer: row })
                            : undefined
                };
            });
            if (result.outcome === 'SKIPPED') summary.skipped++;
            else if (result.outcome === 'ALREADY_OPEN') summary.alreadyOpen++;
            else {
                summary.opened++;
                if (!result.enteredGrace) summary.skipped++;
                if (result.enteredGrace && result.row.userId) {
                    const vertical = VerticalEnumSchema.safeParse(result.row.vertical);
                    const subject = result.agreementLines
                        ? { subscriptionClass: 'ACUERDO' as const, ...result.agreementLines }
                        : vertical.success
                          ? { subscriptionClass: 'PRINCIPAL' as const, vertical: vertical.data }
                          : undefined;
                    if (subject && !isAgreementChild(result.row))
                        emitBillingFact({
                            sink: ports.billingFacts,
                            fact: {
                                kind: 'GRACE_STARTED',
                                userId: result.row.userId,
                                ...subject,
                                subscriptionId: result.row.id,
                                actorKind: 'SYSTEM',
                                occurredAt: now,
                                graceStartedAt: now,
                                graceEndsAt,
                                daysOfGrace: graceDays
                            }
                        });
                }
            }
        } catch (error) {
            summary.errors++;
            logger.error(
                { subscriptionId: candidate.id, error },
                'Manual installment opening failed'
            );
        }
    }
    return summary;
}
