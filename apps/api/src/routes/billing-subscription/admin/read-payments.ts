import { desc, eq, getDb, payments } from '@repo/db';
import type { SubscriptionPayment, SubscriptionPaymentsResponse } from '@repo/schemas';
import { REFUNDABLE_PAYMENT_STATUSES, resolveEntityRefs } from '@repo/service-core';

/**
 * Read the provider payments of one subscription, newest first (HOS-2929). It serves every
 * subscription class: a complement's charges live in `payment` like a principal's.
 *
 * It names the subscription and each payment (person, email, plan), so call it only after checking
 * the actor's permission. A failed read of the names rejects.
 */
export async function readSubscriptionPayments({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<SubscriptionPaymentsResponse> {
    const rows = await getDb()
        .select({
            id: payments.id,
            amount: payments.amount,
            currency: payments.currency,
            status: payments.status,
            factAt: payments.factAt,
            refundedAmount: payments.refundedAmount
        })
        .from(payments)
        .where(eq(payments.subscriptionId, subscriptionId))
        .orderBy(desc(payments.factAt), desc(payments.id));
    const { refFor } = await resolveEntityRefs({
        refs: [
            { type: 'subscription', id: subscriptionId },
            ...rows.map(({ id }) => ({ type: 'payment' as const, id }))
        ]
    });
    return {
        subscription: refFor({ type: 'subscription', id: subscriptionId }),
        items: rows.map((row) => ({
            id: row.id,
            amount: row.amount,
            currency: row.currency,
            status: row.status as SubscriptionPayment['status'],
            factAt: row.factAt.toISOString(),
            refundedAmount: row.refundedAmount,
            settleable: REFUNDABLE_PAYMENT_STATUSES.includes(row.status),
            ref: refFor({ type: 'payment', id: row.id })
        }))
    };
}
