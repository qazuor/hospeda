import type { Clock } from '@repo/billing-verticals-contract';
import { eq, getDb, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { AMOUNT_NOT_COMPARED_STATUSES } from '../reconciliation/sweep/comparisons/amount-comparison.js';
import { createCutExpectedAmountPolicy } from '../reconciliation/sweep/comparisons/expected-amount.js';
import { mutatePlanChangeAmount } from './request-plan-change-support.js';

const logger = createLogger('restore-plan-change-amount');

/**
 * Puts the provider amount back when it was mutated but the local write of the plan change was
 * refused. It sends what the reconciliation sweep expects for the state now in force (anchor,
 * queued change and live promos), so both agree. It never throws: the caller is already failing,
 * and an amount left wrong is found by the sweep.
 *
 * @param input.subscriptionId - The subscription whose local write was refused.
 * @param input.authorizationId - Its provider authorization, already mutated.
 * @param ports - Provider and clock.
 */
export async function restorePlanChangeAmount(
    input: { readonly subscriptionId: string; readonly authorizationId: string },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
): Promise<void> {
    try {
        const [subscription] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, input.subscriptionId))
            .limit(1);
        if (!subscription || AMOUNT_NOT_COMPARED_STATUSES.includes(subscription.status)) return;
        const expected = await createCutExpectedAmountPolicy().expectedAmount({
            subscription,
            purpose: { kind: 'AUTHORIZATION' }
        });
        if (expected.kind === 'NOT_COMPARABLE') {
            logger.error(
                { ...input, reason: expected.reason },
                'Plan change refused and its previous amount cannot be computed'
            );
            return;
        }
        await mutatePlanChangeAmount({
            authorizationId: input.authorizationId,
            amount: { amountMinor: expected.amountMinor, currency: expected.currency },
            clock: ports.clock,
            provider: ports.provider
        });
    } catch (error) {
        logger.error(
            { ...input, error },
            'Could not restore the amount of a refused plan change; the sweep reports it'
        );
    }
}
