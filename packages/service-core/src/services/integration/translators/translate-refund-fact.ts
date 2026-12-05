import type { IntegrationTranslator } from '../integration-translator.types';
import { readRefundedPayment } from './billing-credit';
import type { FactRow } from './fact-values';
import { factString } from './fact-values';
import type { IntegrationPaymentRef } from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/** The refund status that moved money back (`refund.status`). */
const EXECUTED = 'EXECUTED';

/** An integer column of a fact side, or null. */
function factInteger(input: { readonly row: FactRow; readonly column: string }): number | null {
    const value = input.row?.[input.column];
    return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/**
 * Translates a `refund` fact (HOS-2780 spec 7.3, 7.13; contract v1 event 11).
 *
 * A refund that reaches `EXECUTED` → `payment.refunded` with `kind: 'refund'`, once:
 * on the UPDATE that moves it there (RF1 / provider path), or on an INSERT born
 * `EXECUTED` (RF4 settles a refund that already happened outside the flow,
 * `settle-external-refund.service.ts`). Any other status change emits nothing.
 *
 * - `creditId` = the covered period of the refunded payment, open or released, and
 *   `sequence` is that credit's (spec 7.13). A payment that never had one is still
 *   emitted (owner decision, 2026-12-05) with `creditId` and `sequence` null:
 *   - a `COBRO_DUPLICADO` charge (or any uncredited payment) of a `PRINCIPAL` /
 *     `COMPLEMENTO` keeps its `subscriptionId`, `chainId` and subject;
 *   - a one-time addon instance payment has no subscription, so `subscriptionId` and
 *     `chainId` are null too; the subject is the instance owner and, when derivable,
 *     its vertical (null otherwise, spec 7.4);
 *   - a `LAPIDA` payment has no owner at all and stays refused (`PAYMENT_WITHOUT_OWNER`,
 *     requeueable): see `readRefundedPayment`.
 * - `amountMinor` = the refund's amount; `partial` = it is below the payment's amount
 *   (a manual payment's amount is its period's billing option amount).
 * - `executedAt` = the capture instant: the refund row stores no execution time, and
 *   the fact is captured by the very write that executed it.
 */
export const translateRefundFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const executedNow =
        factString({ row: fact.new, column: 'status' }) === EXECUTED &&
        (fact.op === 'INSERT' || factString({ row: fact.old, column: 'status' }) !== EXECUTED);
    if (!executedNow) return [];
    const amountMinor = factInteger({ row: fact.new, column: 'amount' });
    const payment: IntegrationPaymentRef = {
        paymentId: factString({ row: fact.new, column: 'payment_id' }),
        manualPaymentId: factString({ row: fact.new, column: 'manual_payment_id' })
    };
    if (amountMinor === null || (payment.paymentId === null && payment.manualPaymentId === null)) {
        return [];
    }

    const refundId = fact.rowId;
    const refunded = await readRefundedPayment({ read, payment, asOfFactId: fact.id });
    return [
        {
            type: 'payment.refunded',
            occurredAt: fact.capturedAt,
            subject: refunded.subject,
            naturalKey: `payment.refunded:${refundId}`,
            data: {
                creditId: refunded.creditId,
                paymentId: payment.paymentId,
                manualPaymentId: payment.manualPaymentId,
                refundId,
                subscriptionId: refunded.subscriptionId,
                chainId: refunded.chainId,
                sequence: refunded.sequence,
                kind: 'refund',
                amountMinor,
                partial: amountMinor < refunded.amountMinor,
                executedAt: fact.capturedAt.toISOString(),
                currency: 'ARS'
            }
        }
    ];
};
