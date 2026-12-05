import type { IntegrationTranslator } from '../integration-translator.types';
import { CHARGEBACK_REASON, chargebackRefundedDraft } from './chargeback-drafts';
import { factDate, factString } from './fact-values';
import type { IntegrationPaymentRef } from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/**
 * Translates a `reconciliation_mark_payment` fact (HOS-2780 D-6, spec 7.3, 7.13;
 * contract v1 event 11; owner decision, 2026-12-05): one charged-back payment, one
 * event.
 *
 * Every payment hung on a `CONTRACARGO` mark is a payment the payer charged back: the
 * first one, hung in the same transaction that opens the mark, and every later one,
 * which `openReconciliationMark` ACCUMULATES on the still-open mark (one more row, a
 * version bump, no mark INSERT). So each INSERT here emits `payment.refunded` with
 * `kind: 'chargeback'` for its own payment, at `hung_at` (when that chargeback was
 * recorded), key `payment.refunded:chargeback:<markId>:<payment>` (spec 8.2). The
 * mark's own INSERT emits nothing for hung payments (`translateReconciliationMarkFact`),
 * so there is exactly one event per (mark, payment).
 *
 * A row hung on a mark of any other reason emits nothing. The row is only ever
 * inserted (nothing is watched), and its mark's reason never changes.
 */
export const translateReconciliationMarkPaymentFact: IntegrationTranslator<
    IntegrationReadPort
> = async ({ fact, read }) => {
    if (fact.op !== 'INSERT') return [];
    const markId = factString({ row: fact.new, column: 'mark_id' });
    const hungAt = factDate({ row: fact.new, column: 'hung_at' });
    const payment: IntegrationPaymentRef = {
        paymentId: factString({ row: fact.new, column: 'payment_id' }),
        manualPaymentId: factString({ row: fact.new, column: 'manual_payment_id' })
    };
    if (markId === null || hungAt === null) return [];
    if (payment.paymentId === null && payment.manualPaymentId === null) return [];
    if ((await read.readMarkReason({ markId })) !== CHARGEBACK_REASON) return [];
    return [
        await chargebackRefundedDraft({
            read,
            markId,
            payment,
            executedAt: hungAt,
            asOfFactId: fact.id
        })
    ];
};
