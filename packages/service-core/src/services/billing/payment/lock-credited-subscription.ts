import { type DrizzleClient, eq, type SelectSubscription, subscriptions } from '@repo/db';
import { lockCustomerRow } from '../agreement/lock-customer-row';

/**
 * Locks what a credit needs before it touches the payment: the customer's `users` row, then the
 * subscription.
 *
 * - `users` before the subscription, because the credit remembers the payer email on that row
 *   (`rememberPayerEmail`) while it holds the subscription, and a plan change that inherits Tourist
 *   VIP locks the customer first and the predecessor after. In the opposite order the two would
 *   deadlock. The owner of a subscription does not change, so reading it without a lock is safe.
 * - The subscription before the payment (HOS-2223): the caller read the payment without a lock and
 *   its optimistic UPDATE revalidates `status = 'PENDING'` and `version`, so nothing read before
 *   this lock is trusted. S19 (`reactivateSuspended` -> `retainPaymentForSuccession`) and S1
 *   (`readLockedSuccessorWindowPredecessor`) take the subscription before any payment too; locking
 *   the payment first here would deadlock against S19 on the same charge. Held until commit, so S1
 *   never persists a window decided on "no credited charge" while this credit is in flight.
 *
 * @param input.tx - The credit transaction
 * @param input.subscriptionId - The subscription of the payment, if it has one
 * @returns The locked subscription, or `undefined` when the payment belongs to none
 */
export async function lockCreditedSubscription(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string | null;
}): Promise<SelectSubscription | undefined> {
    const { tx, subscriptionId } = input;
    if (!subscriptionId) return undefined;
    const [owner] = await tx
        .select({ userId: subscriptions.userId })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1);
    if (owner?.userId) await lockCustomerRow({ tx, userId: owner.userId });
    const [subscription] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1)
        .for('update');
    return subscription;
}
