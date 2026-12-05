import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import type { IntegrationTranslator } from '../integration-translator.types';
import { readRefundedPayment } from './billing-credit';
import { factDate, factString } from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';

/** Reason 17 (MOT:17): the payer disputed a credited charge with their bank. */
const CHARGEBACK_REASON = 'CONTRACARGO';

/** The outcome that gives the money back to Hospeda (D-6). */
const REVERSED = 'REVERSED';

/**
 * Translates a `reconciliation_mark` fact (HOS-2780 D-6, spec 7.3, 7.13; contract v1
 * event 11 and addendum event 13). Only `CONTRACARGO` marks produce events.
 *
 * - INSERT of a `CONTRACARGO` mark → `payment.refunded` with `kind: 'chargeback'`:
 *   `refundId: null`, `partial: false`, `amountMinor` = the payment's amount,
 *   `executedAt` = `placed_at`. The payment is the one hung on the mark
 *   (`reconciliation_mark_payment`) or named by its opening event, both written in the
 *   same transaction as the INSERT.
 * - `chargeback_outcome` becomes `REVERSED` → `payment.chargeback_reversed`, at
 *   `lifted_at` (the lift writes both in one UPDATE). `UPHELD` emits nothing: the
 *   chargeback already counted.
 *
 * The payment's fields resolve as for refunds (spec 7.13, `readRefundedPayment`): a
 * payment that never had a covered period is emitted with `creditId` and `sequence`
 * null (owner decision, 2026-12-05); a mark on a one-time addon instance (HOS-2391)
 * has no subscription, so `subscriptionId` and `chainId` are null too, and its subject
 * is the instance owner. A `LAPIDA` payment (no owner) stays refused. The payment is
 * the one hung on the mark, or, for a one-time addon chargeback (which hangs none), the
 * one its opening event names (`readMarkPayment`); a mark with neither is refused as
 * `CHARGEBACK_WITHOUT_PAYMENT`, since the amount is unknown.
 *
 * Known v1 limit: a second chargeback on another payment of the same subscription
 * while the mark is open ACCUMULATES on that mark (`openReconciliationMark` hangs one
 * more payment and inserts no mark), so it produces no fact. The natural keys are per
 * mark (spec 8.2), so the events carry the first payment hung on it.
 */
export const translateReconciliationMarkFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    if (factString({ row: fact.new, column: 'reason' }) !== CHARGEBACK_REASON) return [];
    const markId = fact.rowId;
    const placedAt = factDate({ row: fact.new, column: 'placed_at' });
    const reversedNow =
        fact.op === 'UPDATE' &&
        factString({ row: fact.new, column: 'chargeback_outcome' }) === REVERSED &&
        factString({ row: fact.old, column: 'chargeback_outcome' }) !== REVERSED;
    if (fact.op === 'UPDATE' && !reversedNow) return [];
    if (fact.op === 'INSERT' && placedAt === null) return [];

    const payment = await read.readMarkPayment({ markId });
    if (!payment) {
        throw new IntegrationFactUndecidedError({
            code: 'CHARGEBACK_WITHOUT_PAYMENT',
            detail: `mark ${markId}`
        });
    }
    const charged = await readRefundedPayment({ read, payment, asOfFactId: fact.id });

    if (fact.op === 'INSERT' && placedAt !== null) {
        return [
            {
                type: 'payment.refunded',
                occurredAt: placedAt,
                subject: charged.subject,
                naturalKey: `payment.refunded:chargeback:${markId}`,
                data: {
                    creditId: charged.creditId,
                    paymentId: payment.paymentId,
                    manualPaymentId: payment.manualPaymentId,
                    refundId: null,
                    subscriptionId: charged.subscriptionId,
                    chainId: charged.chainId,
                    sequence: charged.sequence,
                    kind: 'chargeback',
                    amountMinor: charged.amountMinor,
                    partial: false,
                    executedAt: placedAt.toISOString(),
                    currency: 'ARS'
                }
            }
        ];
    }

    const reversedAt = factDate({ row: fact.new, column: 'lifted_at' }) ?? fact.capturedAt;
    return [
        {
            type: 'payment.chargeback_reversed',
            occurredAt: reversedAt,
            subject: charged.subject,
            naturalKey: `payment.chargeback_reversed:${markId}`,
            data: {
                creditId: charged.creditId,
                markId,
                paymentId: payment.paymentId,
                manualPaymentId: payment.manualPaymentId,
                subscriptionId: charged.subscriptionId,
                chainId: charged.chainId,
                sequence: charged.sequence,
                amountMinor: charged.amountMinor,
                reversedAt: reversedAt.toISOString(),
                currency: 'ARS'
            }
        }
    ];
};
