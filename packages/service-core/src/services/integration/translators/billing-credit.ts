/**
 * The credit-side reads shared by the HOS-2780 `covered_period`, `refund` and
 * `reconciliation_mark` translators (spec 7.5, 7.13): the subscription, chain and
 * `sequence` of a credit, and the amount of a payment.
 */
import type { IntegrationEventSubject } from '@repo/schemas';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import { billingSubject, creditSequence } from './billing-values';
import type {
    IntegrationCredit,
    IntegrationPaymentRef,
    IntegrationSubscriptionRow
} from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/** Where a credit sits: its subscription, subject, chain and `sequence`. */
export interface IntegrationCreditContext {
    readonly subscription: IntegrationSubscriptionRow;
    readonly subject: IntegrationEventSubject;
    readonly chainId: string;
    readonly sequence: number;
}

/**
 * Reads the context of a credit of `subscriptionId` starting at `periodStart`.
 *
 * @param input - `{ read, subscriptionId, periodStart }`.
 * @returns The context, or null for a subscription that never produces an event (a
 *   `LAPIDA`, or a row without owner or vertical).
 */
export async function readCreditContext(input: {
    readonly read: IntegrationReadPort;
    readonly subscriptionId: string;
    readonly periodStart: Date;
}): Promise<IntegrationCreditContext | null> {
    const { read } = input;
    const subscription = await read.readSubscription({ subscriptionId: input.subscriptionId });
    if (!subscription || subscription.class === 'LAPIDA') return null;
    const subject = billingSubject(subscription);
    if (!subject) return null;
    const chain = await read.readChain({ subscriptionId: subscription.id });
    const chainPeriodStarts = await read.readCreditedPeriodStarts({
        subscriptionIds: chain.memberIds
    });
    return {
        subscription,
        subject,
        chainId: chain.rootId,
        sequence: creditSequence({ periodStart: input.periodStart, chainPeriodStarts })
    };
}

/**
 * The credit of a refunded or charged-back payment and its context (spec 7.13).
 *
 * The contract sends `creditId: null` when the payment never had a covered period
 * (a one-time addon payment, a `COBRO_DUPLICADO` charge, a `LAPIDA`), but it still
 * requires `subscriptionId`, `chainId` and a positive `sequence`, which such a
 * payment does not have. That case is left to the owner: the fact fails with
 * `<code>` and stays requeueable.
 *
 * @param input - `{ read, payment, code }`: the payment and the failure code to use.
 * @returns The credit and its context.
 * @throws IntegrationFactUndecidedError `<code>` when the payment has no credit, or its
 *   subscription never produces events.
 */
export async function readPaymentCredit(input: {
    readonly read: IntegrationReadPort;
    readonly payment: IntegrationPaymentRef;
    readonly code: string;
}): Promise<{ readonly credit: IntegrationCredit; readonly context: IntegrationCreditContext }> {
    const credit = await input.read.readCreditOfPayment(input.payment);
    const context = credit
        ? await readCreditContext({
              read: input.read,
              subscriptionId: credit.subscriptionId,
              periodStart: credit.periodStart
          })
        : null;
    if (!credit || !context) {
        throw new IntegrationFactUndecidedError({
            code: input.code,
            detail: `payment ${input.payment.paymentId ?? input.payment.manualPaymentId} has no covered period`
        });
    }
    return { credit, context };
}

/**
 * The amount of a credited payment: the provider payment's amount, or, for a manual
 * payment (which stores none), the amount of the billing option that governed its
 * period (AC-10), as of `asOfFactId`.
 *
 * @param input - `{ read, payment, credit, asOfFactId }`.
 * @returns The amount in centavos.
 * @throws IntegrationFactUndecidedError `PAYMENT_AMOUNT_UNKNOWN` when it cannot be read.
 */
export async function readPaymentAmount(input: {
    readonly read: IntegrationReadPort;
    readonly payment: IntegrationPaymentRef;
    readonly credit: IntegrationCredit;
    readonly asOfFactId: number;
}): Promise<number> {
    const { read, payment, credit } = input;
    if (payment.paymentId) {
        const row = await read.readPayment({ paymentId: payment.paymentId });
        if (row) return row.amount;
    } else {
        const anchor = await read.readAnchorAt({
            subscriptionId: credit.subscriptionId,
            at: credit.periodStart
        });
        const option = anchor
            ? await read.readPlanOption({ ...anchor, asOfFactId: input.asOfFactId })
            : null;
        if (option) return option.amount;
    }
    throw new IntegrationFactUndecidedError({
        code: 'PAYMENT_AMOUNT_UNKNOWN',
        detail: `credit ${credit.id}`
    });
}
