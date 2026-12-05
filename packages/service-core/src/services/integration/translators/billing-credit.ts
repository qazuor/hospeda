/**
 * The credit-side reads shared by the HOS-2780 `covered_period`, `refund`,
 * `reconciliation_mark` and `reconciliation_mark_payment` translators (spec 7.5, 7.13): the subscription, chain and
 * `sequence` of a credit, the amount of a payment, and what a refunded or charged-back
 * payment's events say about it.
 */
import type { IntegrationEventSubject } from '@repo/schemas';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import { billingSubject, creditSequence } from './billing-values';
import type {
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

/** The period whose billing option prices a manual payment (it stores no amount). */
export interface IntegrationPaymentAnchor {
    readonly subscriptionId: string;
    readonly periodStart: Date;
}

/**
 * The amount of a payment: the provider payment's amount, or, for a manual payment
 * (which stores none), the amount of the billing option that governed `anchor`'s
 * period (AC-10), as of `asOfFactId`.
 *
 * @param input - `{ read, payment, anchor, asOfFactId }`; `anchor` is required for a
 *   manual payment and ignored for a provider payment.
 * @returns The amount in centavos.
 * @throws IntegrationFactUndecidedError `PAYMENT_AMOUNT_UNKNOWN` when it cannot be read.
 */
export async function readPaymentAmount(input: {
    readonly read: IntegrationReadPort;
    readonly payment: IntegrationPaymentRef;
    readonly anchor: IntegrationPaymentAnchor | null;
    readonly asOfFactId: number;
}): Promise<number> {
    const { read, payment, anchor } = input;
    if (payment.paymentId) {
        const row = await read.readPayment({ paymentId: payment.paymentId });
        if (row) return row.amount;
    } else if (anchor) {
        const pair = await read.readAnchorAt({
            subscriptionId: anchor.subscriptionId,
            at: anchor.periodStart
        });
        const option = pair
            ? await read.readPlanOption({ ...pair, asOfFactId: input.asOfFactId })
            : null;
        if (option) return option.amount;
    }
    throw new IntegrationFactUndecidedError({
        code: 'PAYMENT_AMOUNT_UNKNOWN',
        detail: `payment ${payment.paymentId ?? payment.manualPaymentId}`
    });
}

/**
 * Everything `payment.refunded` and `payment.chargeback_reversed` say about the
 * payment they are about (spec 7.13). Each field is null only when the thing it names
 * does not exist for that payment.
 */
export interface IntegrationRefundedPayment {
    readonly subject: IntegrationEventSubject;
    /** The payment's `covered_period.id`, open or released; null when it never had one. */
    readonly creditId: string | null;
    /** The payment's subscription; null for a one-time addon instance payment. */
    readonly subscriptionId: string | null;
    /** The subscription's chain root; null exactly when `subscriptionId` is. */
    readonly chainId: string | null;
    /** The credit's `sequence` (spec 7.5); null exactly when `creditId` is. */
    readonly sequence: number | null;
    /** The payment's amount in centavos. */
    readonly amountMinor: number;
}

/** A refused payment: no event can name its subject. */
function undecided(input: {
    readonly code: string;
    readonly payment: IntegrationPaymentRef;
    readonly why: string;
}): IntegrationFactUndecidedError {
    return new IntegrationFactUndecidedError({
        code: input.code,
        detail: `payment ${input.payment.paymentId ?? input.payment.manualPaymentId} ${input.why}`
    });
}

/**
 * Reads the subject, credit, subscription, chain, `sequence` and amount of a refunded
 * or charged-back payment (spec 7.13, owner decision 2026-12-05).
 *
 * | The payment | `creditId` / `sequence` | `subscriptionId` / `chainId` | `subject` |
 * |---|---|---|---|
 * | credited a covered period | set | set | the subscription's |
 * | of a `PRINCIPAL` / `COMPLEMENTO` that never credited it (a `COBRO_DUPLICADO` charge) | null | set | the subscription's |
 * | of a one-time addon instance (`payment.addon_instance_id`) | null | null | the instance owner; the vertical when derivable, else null |
 * | of a `LAPIDA` (a tombstone has no owner) | refused | refused | refused |
 *
 * A `LAPIDA` is the receipt tombstone of an unknown authorization's charge: it has no
 * user and no vertical (`insertReceiptTombstone`), so no event can name a subject. It
 * stays refused with `PAYMENT_WITHOUT_OWNER` (requeueable) until the owner decides.
 *
 * @param input - `{ read, payment, asOfFactId }`.
 * @returns The payment's event fields.
 * @throws IntegrationFactUndecidedError `PAYMENT_WITHOUT_OWNER` for a `LAPIDA` or a
 *   payment whose subscription or instance cannot be read; `PAYMENT_AMOUNT_UNKNOWN`
 *   when the amount cannot be read.
 */
export async function readRefundedPayment(input: {
    readonly read: IntegrationReadPort;
    readonly payment: IntegrationPaymentRef;
    readonly asOfFactId: number;
}): Promise<IntegrationRefundedPayment> {
    const { read, payment, asOfFactId } = input;
    const credit = await read.readCreditOfPayment(payment);
    if (credit) {
        const context = await readCreditContext({
            read,
            subscriptionId: credit.subscriptionId,
            periodStart: credit.periodStart
        });
        if (!context) {
            throw undecided({ code: 'PAYMENT_WITHOUT_OWNER', payment, why: 'has no owner' });
        }
        const amountMinor = await readPaymentAmount({
            read,
            payment,
            anchor: { subscriptionId: credit.subscriptionId, periodStart: credit.periodStart },
            asOfFactId
        });
        return {
            subject: context.subject,
            creditId: credit.id,
            subscriptionId: context.subscription.id,
            chainId: context.chainId,
            sequence: context.sequence,
            amountMinor
        };
    }

    let subscriptionId: string | null = null;
    let anchor: IntegrationPaymentAnchor | null = null;
    let addonInstanceId: string | null = null;
    if (payment.paymentId) {
        const row = await read.readPayment({ paymentId: payment.paymentId });
        subscriptionId = row?.subscriptionId ?? null;
        addonInstanceId = row?.addonInstanceId ?? null;
    } else if (payment.manualPaymentId) {
        anchor = await read.readManualPayment({ manualPaymentId: payment.manualPaymentId });
        subscriptionId = anchor?.subscriptionId ?? null;
    }
    const amountMinor = await readPaymentAmount({ read, payment, anchor, asOfFactId });

    if (subscriptionId) {
        const subscription = await read.readSubscription({ subscriptionId });
        const subject =
            subscription && subscription.class !== 'LAPIDA' ? billingSubject(subscription) : null;
        if (!subscription || !subject) {
            throw undecided({ code: 'PAYMENT_WITHOUT_OWNER', payment, why: 'has no owner' });
        }
        const chain = await read.readChain({ subscriptionId: subscription.id });
        return {
            subject,
            creditId: null,
            subscriptionId: subscription.id,
            chainId: chain.rootId,
            sequence: null,
            amountMinor
        };
    }
    const instance = addonInstanceId
        ? await read.readAddonInstanceSubject({ addonInstanceId })
        : null;
    if (!instance) {
        throw undecided({ code: 'PAYMENT_WITHOUT_OWNER', payment, why: 'has no owner' });
    }
    return {
        subject: {
            userId: instance.userId,
            vertical: instance.vertical as IntegrationEventSubject['vertical']
        },
        creditId: null,
        subscriptionId: null,
        chainId: null,
        sequence: null,
        amountMinor
    };
}
