import type { CreatePendingAuthorizationInput, PendingAuthorizationRow } from '@repo/db';
import { getDb, subscriptionModel } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { holdsUnusedRedemption, readCheckoutPromoCode } from '../promo/checkout-promo-code';
import { attachCheckoutPromos } from '../promo/checkout-promos';
import { readLivePromos } from '../promo/live-promos';
import { assertPromoCodeAvailable } from '../promo/promo-availability';
import { readAnchoredBillingOption } from '../read-anchored-billing-option';
import { lockCustomerForVipPlanPurchase } from './assert-no-agreement-tourist-line-for-vip-plan';

/**
 * HOS-3104: creates the S1 pending row and attaches its checkout promos in ONE
 * transaction (`attachCheckoutPromos`). A typed code that is refused rolls the
 * row back too, so no pending attempt is ever left for the creations sweep to
 * authorize at an amount the person did not ask for.
 *
 * @param input.create - The pending row to create (its own `tx` is ignored)
 * @param input.inheritsTouristVip - Whether the plan version inherits Tourist VIP
 * @param input.promoCode - The code typed at checkout, if any
 * @param input.now - The checkout instant
 */
export async function createPendingWithPromos(input: {
    readonly create: Omit<CreatePendingAuthorizationInput, 'tx'>;
    /** Whether the plan version inherits Tourist VIP: it decides under the customer lock (D26). */
    readonly inheritsTouristVip: boolean;
    readonly promoCode?: string;
    readonly now: Date;
}): Promise<PendingAuthorizationRow> {
    const { create } = input;
    const option = await readAnchoredBillingOption({
        subscription: {
            planVersionId: create.planVersionId,
            billingOptionId: create.billingOptionId
        }
    });
    if (!option)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Anchored billing option missing');
    return getDb().transaction(async (tx) => {
        await lockCustomerForVipPlanPurchase({
            tx,
            userId: create.userId,
            inheritsTouristVip: input.inheritsTouristVip
        });
        const pending = await subscriptionModel.createPendingAuthorization({ ...create, tx });
        await attachCheckoutPromos({
            tx,
            userId: create.userId,
            subscriptionId: pending.subscription.id,
            vertical: create.vertical,
            option,
            typedCode: input.promoCode,
            now: input.now
        });
        return pending;
    });
}

/** Thrown inside a dry-run attach to roll its transaction back on success. */
class DryRunRollback extends Error {}

/**
 * HOS-3104: attaches a code typed now to a pending row S1 keeps (the retry after
 * a rejected creation mints a new key on the same row), in its own transaction,
 * before the provider is asked for the amount again. The code is judged against
 * the promos the row already holds (review H1), and one it already holds is a
 * no-op (review L2).
 *
 * With `dryRun` the same attach runs and is rolled back: S1 calls it before it
 * REPLACES a reusable row (review L1). The replacement carries every unused
 * promo of the replaced row, so judging the code against that row is judging it
 * against what the new attempt will hold, and a code that will be refused is
 * refused BEFORE `replacePendingAttempt` cancels the live preapproval.
 *
 * @param input.subscription - The pending row kept (or about to be replaced) by S1
 * @param input.promoCode - The code typed now
 * @param input.now - The checkout instant
 * @param input.dryRun - Judge only; write nothing
 */
export async function attachPromoToKeptPending(input: {
    readonly subscription: {
        readonly id: string;
        readonly userId: string | null;
        readonly vertical: string | null;
        readonly planVersionId: string | null;
        readonly billingOptionId: string | null;
    };
    readonly promoCode: string;
    readonly now: Date;
    readonly dryRun?: boolean;
}): Promise<void> {
    const { subscription } = input;
    if (
        !subscription.userId ||
        !subscription.vertical ||
        !subscription.planVersionId ||
        !subscription.billingOptionId
    )
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Pending row has no anchor');
    const option = await readAnchoredBillingOption({
        subscription: {
            planVersionId: subscription.planVersionId,
            billingOptionId: subscription.billingOptionId
        }
    });
    if (!option)
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Anchored billing option missing');
    const { userId, vertical } = subscription;
    try {
        await getDb().transaction(async (tx) => {
            await attachCheckoutPromos({
                tx,
                userId,
                subscriptionId: subscription.id,
                vertical,
                option,
                typedCode: input.promoCode,
                now: input.now
            });
            if (input.dryRun) throw new DryRunRollback();
        });
    } catch (error) {
        if (!(error instanceof DryRunRollback)) throw error;
    }
}

/**
 * HOS-3104: whether a reusable pending attempt already carries the code typed
 * now. When it does not, S1 replaces the attempt instead of answering the stored
 * checkout link, whose preapproval was created without that discount.
 */
export async function pendingCarriesCode(input: {
    readonly subscriptionId: string;
    readonly code: string;
}): Promise<boolean> {
    const live = await readLivePromos({ subscriptionId: input.subscriptionId });
    return live.some((promo) => promo.code === input.code.trim());
}

/**
 * HOS-3104: refuses a typed code that can never be redeemed (unknown, system,
 * not a discount, another vertical, closed, out of its window or quota) BEFORE
 * S1 touches any attempt for it. The full rules run again when the code is
 * attached. A code the user already holds unused on an unpaid attempt of the
 * vertical is a resubmission: its availability is not judged again (review L2).
 */
export async function assertTypedCodeRedeemable(input: {
    readonly userId: string;
    readonly code: string;
    readonly vertical: string;
    readonly now: Date;
}): Promise<void> {
    await getDb().transaction(async (tx) => {
        const promo = await readCheckoutPromoCode({
            tx,
            code: input.code.trim(),
            vertical: input.vertical
        });
        if (
            await holdsUnusedRedemption({
                tx,
                userId: input.userId,
                vertical: input.vertical,
                promoCodeId: promo.id
            })
        )
            return;
        await assertPromoCodeAvailable({ tx, promo, now: input.now });
    });
}
