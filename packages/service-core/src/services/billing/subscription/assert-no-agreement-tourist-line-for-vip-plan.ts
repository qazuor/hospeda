import type { DrizzleClient } from '@repo/db';
import { agreementTouristVipRedundant } from '../agreement/agreement-errors.js';
import { findLiveAgreementChild } from '../agreement/live-agreement-child-reads.js';
import { lockCustomerRow } from '../agreement/lock-customer-row.js';

/**
 * Refuses a standalone purchase of a plan whose version inherits Tourist VIP when the customer
 * already holds a live agreement tourist child (D26, AC-7.10): they would pay twice for the
 * benefit, and `cancelInheritedTouristVips` never cancels an agreement child.
 *
 * @param input.userId - The account that would hold the new commitment
 * @param input.inheritsTouristVip - Whether the chosen plan version inherits Tourist VIP
 * @param input.tx - The caller's transaction, when it has one
 * @throws {ServiceError} 422 `VALIDATION_ERROR`, reason `AGREEMENT_TOURIST_VIP_REDUNDANT`
 */
export async function assertNoAgreementTouristLineForVipPlan(input: {
    readonly userId: string;
    readonly inheritsTouristVip: boolean;
    readonly tx?: DrizzleClient;
}): Promise<void> {
    if (!input.inheritsTouristVip) return;
    const child = await findLiveAgreementChild({
        userId: input.userId,
        vertical: 'tourist',
        tx: input.tx
    });
    if (child) throw agreementTouristVipRedundant();
}

/**
 * The same refusal, decided inside the transaction that writes the purchase. The early check runs
 * unlocked, so an agreement could be signed between it and the write. Here the customer's `users`
 * row is locked first (the first level of the agreement lock order, taken too by every act that
 * gives birth to an agreement's children) and the child is read again: whichever commits first is
 * seen by the other. A plan that does not inherit Tourist VIP takes no lock.
 *
 * Call it before any other lock of the transaction.
 *
 * @param input.tx - The transaction that inserts the subscription
 * @throws {ServiceError} 422 `VALIDATION_ERROR`, reason `AGREEMENT_TOURIST_VIP_REDUNDANT`
 */
export async function lockCustomerForVipPlanPurchase(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly inheritsTouristVip: boolean;
}): Promise<void> {
    if (!input.inheritsTouristVip) return;
    await lockCustomerRow({ tx: input.tx, userId: input.userId });
    await assertNoAgreementTouristLineForVipPlan(input);
}
