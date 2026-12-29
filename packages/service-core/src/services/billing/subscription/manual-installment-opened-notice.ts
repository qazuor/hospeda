import type { DrizzleClient, SelectSubscription } from '@repo/db';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    partnerApplicationModel,
    plans,
    planVersions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject.ts';
import { lastPayableDayBefore } from '../agreement/manual-agreement-calendar.ts';
import { readAgreementHowToPay } from '../agreement/read-agreement-how-to-pay.ts';
import type {
    ExpectedAmount,
    ExpectedAmountPolicy
} from '../reconciliation/sweep/comparisons/expected-amount.js';
import { createCutExpectedAmountPolicy } from '../reconciliation/sweep/comparisons/expected-amount.js';

const logger = createLogger('manual-installment-opened-notice');

/** Outbox template mailed to the owner when a manual installment opens (HOS-2130). */
export const MANUAL_INSTALLMENT_OPENED_TEMPLATE = 'billing.manual-installment-opened';

/**
 * Whether the owner of an installment is mailed: only a subscription paid manually has installments
 * the owner must pay by hand (HOS-2130). The subscription's own method decides, never its vertical
 * (HOS-2196).
 */
export function isManualInstallmentOwnerNotified(input: {
    readonly paymentMethod: string | null;
}): boolean {
    return input.paymentMethod === 'MANUAL';
}

/** Amount snapshot for the mail: ARS only, null when the policy cannot compute it (same rule as the c1 card). */
export function resolveInstallmentAmountSnapshot(input: {
    readonly expected: ExpectedAmount;
}): { readonly amountMinor: number; readonly currency: 'ARS' } | null {
    if (input.expected.kind !== 'COMPARABLE' || input.expected.currency !== 'ARS') return null;
    return { amountMinor: input.expected.amountMinor, currency: 'ARS' };
}

/** Pure payload of the owner mail. Dates serialize to ISO. */
export function buildManualInstallmentOpenedPayload(input: {
    readonly manualPaymentId: string;
    readonly subscriptionId: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly planSlug: string;
    readonly planName: string;
    readonly amount: { readonly amountMinor: number; readonly currency: 'ARS' } | null;
    readonly dueAt: Date;
    readonly firstInstallment: boolean;
}): {
    manualPaymentId: string;
    subscriptionId: string;
    locale: 'es' | 'en' | 'pt';
    planSlug: string;
    planName: string;
    amountMinor: number | null;
    currency: 'ARS' | null;
    dueAt: string;
    firstInstallment: boolean;
} {
    return {
        manualPaymentId: input.manualPaymentId,
        subscriptionId: input.subscriptionId,
        locale: input.locale,
        planSlug: input.planSlug,
        planName: input.planName,
        amountMinor: input.amount?.amountMinor ?? null,
        currency: input.amount?.currency ?? null,
        dueAt: input.dueAt.toISOString(),
        firstInstallment: input.firstInstallment
    };
}

/** The installment a mail is about, inside the transaction that opens it. */
interface OpenedInstallment {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
    readonly manualPaymentId: string;
    readonly periodStart: Date;
    /** Exclusive end of the term to pay. */
    readonly dueAt: Date;
    readonly firstInstallment: boolean;
}

/**
 * The mail of an agreement (HOS-3396): one for its payer, never one per child. It has no plan, so
 * it names the trade name and the lines. Whatever it cannot read throws and undoes the opening:
 * an installment nobody was told about ends in a suspension.
 */
async function enqueueAgreementInstallmentOpenedNotice(input: {
    readonly installment: OpenedInstallment;
    readonly expectedAmounts: ExpectedAmountPolicy;
}): Promise<{ readonly enqueued: boolean }> {
    const { tx, subscription, manualPaymentId, periodStart, dueAt, firstInstallment } =
        input.installment;
    const notice = await readAgreementNoticeSubject({ tx, payerSubscriptionId: subscription.id });
    if (!notice) throw new Error('Agreement installment has no agreement or recipient to notify');
    const expected = await input.expectedAmounts.expectedAmount({
        subscription,
        purpose: { kind: 'PERIOD', chargeCreatedAt: periodStart },
        executor: tx
    });
    const amount = resolveInstallmentAmountSnapshot({ expected });
    if (!amount) throw new Error('Agreement installment has no amount in ARS');
    const { recipient, locale, subject } = notice;
    const template = MANUAL_INSTALLMENT_OPENED_TEMPLATE;
    const { enqueued } = await emailOutboxModel.enqueue(
        {
            recipientUserId: recipient.userId,
            recipientEmail: recipient.email,
            template,
            payload: {
                manualPaymentId,
                subscriptionId: subscription.id,
                locale,
                ...subject,
                ...amount,
                lastPayableDay: lastPayableDayBefore({ dueAt }),
                howToPay: await readAgreementHowToPay({ tx }),
                firstInstallment
            },
            dedupKey: buildEmailDedupKey({
                recipient: recipient.userId,
                template,
                occurrence: buildEventOccurrence({ eventId: manualPaymentId })
            })
        },
        tx
    );
    return { enqueued };
}

/**
 * Enqueues the owner mail inside the caller's installment transaction (HOS-2130).
 *
 * @param input - The installment, its subscription and when its term ends
 * @param ports.expectedAmounts - The policy that prices the installment
 * @returns Whether a row was written
 * @throws For an agreement payer whose agreement, recipient or amount cannot be read
 */
export async function enqueueManualInstallmentOpenedNotice(
    input: OpenedInstallment,
    ports: {
        readonly expectedAmounts?: ExpectedAmountPolicy;
    } = {}
): Promise<{ readonly enqueued: boolean }> {
    const { subscription, tx } = input;
    if (!isManualInstallmentOwnerNotified({ paymentMethod: subscription.paymentMethod }))
        return { enqueued: false };
    const expectedAmounts =
        ports.expectedAmounts ?? createCutExpectedAmountPolicy({ executor: tx });
    if (subscription.class === 'ACUERDO')
        return enqueueAgreementInstallmentOpenedNotice({ installment: input, expectedAmounts });
    const userId = subscription.userId;
    if (!userId) {
        logger.warn(
            { subscriptionId: subscription.id },
            'No user email for installment opened notice'
        );
        return { enqueued: false };
    }
    const [user] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
    if (!user?.email) {
        logger.warn(
            { subscriptionId: subscription.id },
            'No user email for installment opened notice'
        );
        return { enqueued: false };
    }
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx,
        email: user.email
    });
    const [plan] = subscription.planVersionId
        ? await tx
              .select({ slug: plans.slug, name: plans.name })
              .from(planVersions)
              .innerJoin(plans, eq(plans.id, planVersions.planId))
              .where(eq(planVersions.id, subscription.planVersionId))
              .limit(1)
        : [];
    if (!plan) {
        logger.warn({ subscriptionId: subscription.id }, 'No plan for installment opened notice');
        return { enqueued: false };
    }
    let amount: { readonly amountMinor: number; readonly currency: 'ARS' } | null = null;
    try {
        const expected = await expectedAmounts.expectedAmount({
            subscription,
            purpose: { kind: 'PERIOD', chargeCreatedAt: input.periodStart },
            executor: tx
        });
        amount = resolveInstallmentAmountSnapshot({ expected });
        if (!amount)
            logger.warn(
                { subscriptionId: subscription.id },
                'Installment amount is not comparable in ARS'
            );
    } catch (error) {
        logger.error(
            { subscriptionId: subscription.id, error },
            'Could not calculate installment amount'
        );
    }
    const template = MANUAL_INSTALLMENT_OPENED_TEMPLATE;
    const result = await emailOutboxModel.enqueue(
        {
            recipientUserId: userId,
            recipientEmail: user.email,
            template,
            payload: buildManualInstallmentOpenedPayload({
                manualPaymentId: input.manualPaymentId,
                subscriptionId: subscription.id,
                locale,
                planSlug: plan.slug,
                planName: plan.name,
                amount,
                dueAt: input.dueAt,
                firstInstallment: input.firstInstallment
            }),
            dedupKey: buildEmailDedupKey({
                recipient: userId,
                template,
                occurrence: buildEventOccurrence({ eventId: input.manualPaymentId })
            })
        },
        tx
    );
    return { enqueued: result.enqueued };
}
