import { type DrizzleClient, getDb, manualPaymentModel, type SelectSubscription } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { AgreementsMineResponse } from '@repo/schemas';
import { lastPayableDayBefore } from './manual-agreement-calendar';
import { readAgreementAmount } from './read-agreement-amount';

const logger = createLogger('agreement-open-installment');

/** Read the open manual installment using its period's agreement amount and exclusive deadline. */
export async function readAgreementOpenInstallment(input: {
    readonly tx?: DrizzleClient;
    readonly payer: SelectSubscription | null;
}): Promise<AgreementsMineResponse['agreements'][number]['openInstallment']> {
    const { payer } = input;
    if (payer?.class !== 'ACUERDO' || payer.paymentMethod !== 'MANUAL') return null;
    const tx = input.tx ?? getDb();
    const installment = await manualPaymentModel.findAwaitingInstallment({
        tx,
        subscriptionId: payer.id
    });
    if (!installment) return null;
    const first = payer.status === 'PENDING_AUTHORIZATION';
    const dueAt = first ? payer.authorizationWindowEndsAt : payer.graceEndsAt;
    if (!dueAt) {
        logger.warn(
            { payerSubscriptionId: payer.id },
            'Open agreement installment has no payment deadline'
        );
        return null;
    }
    const amount = await readAgreementAmount({
        tx,
        payerSubscriptionId: payer.id,
        purpose: { kind: 'PERIOD', chargeCreatedAt: installment.periodStart }
    });
    if (amount.kind !== 'COMPARABLE') throw new Error('Open agreement installment has no amount');
    return {
        amountMinor: amount.amountMinor,
        periodStart: installment.periodStart.toISOString(),
        dueAt: dueAt.toISOString(),
        lastPayableDay: lastPayableDayBefore({ dueAt }),
        first
    };
}
