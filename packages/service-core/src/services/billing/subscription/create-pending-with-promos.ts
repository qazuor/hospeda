import type { CreatePendingAuthorizationInput, PendingAuthorizationRow } from '@repo/db';
import { getDb, subscriptionModel } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { attachCheckoutPromos } from '../promo/checkout-promos';
import { readLivePromos } from '../promo/live-promos';
import { assertPromoCodeAvailable } from '../promo/promo-availability';
import { readPromoCode } from '../promo/redeem-discount-eligibility';
import { readAnchoredBillingOption } from '../read-anchored-billing-option';

/**
 * HOS-3104: creates the S1 pending row and attaches its checkout promos in ONE
 * transaction (`attachCheckoutPromos`). A typed code that is refused rolls the
 * row back too, so no pending attempt is ever left for the creations sweep to
 * authorize at an amount the person did not ask for.
 *
 * @param input.create - The pending row to create (its own `tx` is ignored)
 * @param input.promoCode - The code typed at checkout, if any
 * @param input.now - The checkout instant
 */
export async function createPendingWithPromos(input: {
    readonly create: Omit<CreatePendingAuthorizationInput, 'tx'>;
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

/**
 * HOS-3104: attaches a code typed now to a pending row S1 keeps (the retry after
 * a rejected creation mints a new key on the same row), in its own transaction,
 * before the provider is asked for the amount again.
 *
 * @param input.subscription - The pending row kept by S1
 * @param input.promoCode - The code typed now
 * @param input.now - The checkout instant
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
    });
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
 * another vertical, closed, out of its window or quota) BEFORE S1 replaces a
 * reusable attempt for it. The full rules run again when the code is attached.
 */
export async function assertTypedCodeRedeemable(input: {
    readonly code: string;
    readonly vertical: string;
    readonly now: Date;
}): Promise<void> {
    await getDb().transaction(async (tx) => {
        const promo = await readPromoCode({
            tx,
            code: input.code.trim(),
            vertical: input.vertical
        });
        await assertPromoCodeAvailable({ tx, promo, now: input.now });
    });
}
