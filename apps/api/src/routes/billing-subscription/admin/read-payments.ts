import { desc, eq, getDb, payments } from '@repo/db';
import type { SubscriptionPayment } from '@repo/schemas';
import { REFUNDABLE_PAYMENT_STATUSES } from '@repo/service-core';

/**
 * Read the provider payments of one subscription, newest first (HOS-2929). It serves every
 * subscription class: a complement's charges live in `payment` like a principal's.
 */
export async function readSubscriptionPayments({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<{ readonly items: readonly SubscriptionPayment[] }> {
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
    return {
        items: rows.map((row) => ({
            id: row.id,
            amount: row.amount,
            currency: row.currency,
            status: row.status as SubscriptionPayment['status'],
            factAt: row.factAt.toISOString(),
            refundedAmount: row.refundedAmount,
            settleable: REFUNDABLE_PAYMENT_STATUSES.includes(row.status)
        }))
    };
}
