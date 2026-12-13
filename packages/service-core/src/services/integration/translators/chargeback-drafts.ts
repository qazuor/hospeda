/**
 * The chargeback events of the HOS-2780 `reconciliation_mark` and
 * `reconciliation_mark_payment` translators (D-6, spec 7.13, 8.2): one
 * `payment.refunded` (`kind: 'chargeback'`) and, when the mark is lifted in Hospeda's
 * favour, one `payment.chargeback_reversed` per charged-back payment of a `CONTRACARGO`
 * mark. Both translators build their drafts here, so a (mark, payment) pair has one
 * payload and one natural key whichever fact produced it.
 */
import type { IntegrationEventDraft } from '../integration-translator.types';
import { readRefundedPayment } from './billing-credit';
import type { IntegrationPaymentRef } from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/** Reason 17 (MOT:17): the payer disputed a credited charge with their bank. */
export const CHARGEBACK_REASON = 'CONTRACARGO';

/**
 * The payment segment of a chargeback natural key (spec 8.2): `payment:<paymentId>` for
 * a provider payment, `manual_payment:<manualPaymentId>` for a manual one. The source
 * prefix keeps the two id spaces apart.
 *
 * @param payment - The charged-back payment (exactly one id set).
 * @returns The key segment.
 */
export function chargebackPaymentKey(payment: IntegrationPaymentRef): string {
    return payment.paymentId
        ? `payment:${payment.paymentId}`
        : `manual_payment:${payment.manualPaymentId}`;
}

/**
 * Builds the `payment.refunded` (`kind: 'chargeback'`) of one payment of a mark:
 * `refundId: null`, `partial: false`, `amountMinor` = the payment's amount,
 * `occurredAt` = `executedAt`. Key `payment.refunded:chargeback:<markId>:<payment>`.
 *
 * @param input - `{ read, markId, payment, executedAt, asOfFactId }`.
 * @returns The draft.
 * @throws IntegrationFactUndecidedError as `readRefundedPayment` does.
 */
export async function chargebackRefundedDraft(input: {
    readonly read: IntegrationReadPort;
    readonly markId: string;
    readonly payment: IntegrationPaymentRef;
    readonly executedAt: Date;
    readonly asOfFactId: number;
}): Promise<IntegrationEventDraft> {
    const { payment, executedAt } = input;
    const charged = await readRefundedPayment({
        read: input.read,
        payment,
        asOfFactId: input.asOfFactId
    });
    return {
        type: 'payment.refunded',
        occurredAt: executedAt,
        subject: charged.subject,
        naturalKey: `payment.refunded:chargeback:${input.markId}:${chargebackPaymentKey(payment)}`,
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
            executedAt: executedAt.toISOString(),
            currency: 'ARS'
        }
    };
}

/**
 * Builds the `payment.chargeback_reversed` of one payment of a mark lifted as
 * `REVERSED`, at `reversedAt`. Key `payment.chargeback_reversed:<markId>:<payment>`.
 *
 * @param input - `{ read, markId, payment, reversedAt, asOfFactId }`.
 * @returns The draft.
 * @throws IntegrationFactUndecidedError as `readRefundedPayment` does.
 */
export async function chargebackReversedDraft(input: {
    readonly read: IntegrationReadPort;
    readonly markId: string;
    readonly payment: IntegrationPaymentRef;
    readonly reversedAt: Date;
    readonly asOfFactId: number;
}): Promise<IntegrationEventDraft> {
    const { markId, payment, reversedAt } = input;
    const charged = await readRefundedPayment({
        read: input.read,
        payment,
        asOfFactId: input.asOfFactId
    });
    return {
        type: 'payment.chargeback_reversed',
        occurredAt: reversedAt,
        subject: charged.subject,
        naturalKey: `payment.chargeback_reversed:${markId}:${chargebackPaymentKey(payment)}`,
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
    };
}
