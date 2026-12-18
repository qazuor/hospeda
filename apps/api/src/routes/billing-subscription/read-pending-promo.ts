import { getDb, type SelectSubscription } from '@repo/db';
import type { SignupNoticeResponse } from '@repo/schemas';
import {
    composePromoSchedule,
    createCutExpectedAmountPolicy,
    previewCheckoutPromos,
    readLivePromos,
    readRefereeRedemption
} from '@repo/service-core';

/** The promo block of a signup-notice plan (HOS-2382). */
export type SignupNoticePromo = NonNullable<SignupNoticeResponse['plan']['promo']>;

/** Maps the schedule's steps to the notice's wire shape (amounts in minor units). */
function toLaterSteps(
    steps: readonly { readonly fromCharge: number; readonly amountMinor: number }[]
): NonNullable<SignupNoticePromo['later']> {
    return steps.map(({ fromCharge, amountMinor }) => ({ fromCharge, amount: amountMinor }));
}

/**
 * Resolves the promo applied to a pending subscription, so the checkout can
 * show what the provider will actually charge instead of the list price.
 *
 * The amount comes from the expected-amount policy with the `AUTHORIZATION`
 * purpose (what the provider charges next, the same figure the reconciliation
 * sweep compares), never from web-side arithmetic. Returns `null` when the
 * subscription has no live discount, or when its amount is not comparable.
 */
export async function readPendingPromo(input: {
    readonly subscription: SelectSubscription;
    /** The list amount of the subscription's billing option, the base of the later steps. */
    readonly listAmountMinor: number;
}): Promise<SignupNoticePromo | null> {
    const live = await readLivePromos({ subscriptionId: input.subscription.id });
    if (live.length === 0) return null;
    const expected = await createCutExpectedAmountPolicy().expectedAmount({
        subscription: input.subscription,
        purpose: { kind: 'AUTHORIZATION' }
    });
    if (expected.kind !== 'COMPARABLE') return null;
    // HOS-3143: later charges as each promo runs out, from the same promo arithmetic.
    const { chargesLeft, later } = composePromoSchedule({
        listAmountMinor: input.listAmountMinor,
        promos: live.map(({ discountKind, value, remainingCharges }) => ({
            discountKind,
            value,
            charges: remainingCharges
        }))
    });
    // HOS-3143: whether one of them is the referee discount, so the checkout can say so.
    const userId = input.subscription.userId;
    const referee = userId ? await readRefereeRedemption({ tx: getDb(), userId }) : null;
    const referral =
        referee !== null && live.some((promo) => promo.redemptionId === referee.promoRedemptionId);
    return {
        codes: live.map((promo) => promo.code),
        amount: expected.amountMinor,
        chargesLeft,
        later: toLaterSteps(later),
        ...(referral ? { referral: true } : {})
    };
}

/**
 * HOS-3143: the promo a NEW checkout of this option would carry, previewed with
 * the checkout's own rules (`previewCheckoutPromos`: carried codes, the referee
 * discount on a monthly plan, the typed code) and priced with the same
 * composition the authorization uses. Nothing is written.
 *
 * @throws ServiceError for a typed code the checkout would refuse (its reason)
 */
export async function readPreviewPromo(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly plan: Pick<SignupNoticeResponse['plan'], 'amount' | 'currency' | 'cycle'>;
    readonly pendingSubscriptionId: string | null;
    readonly promoCode?: string;
    readonly now: Date;
}): Promise<SignupNoticePromo | null> {
    const preview = await previewCheckoutPromos({
        userId: input.userId,
        vertical: input.vertical,
        option: {
            amount: input.plan.amount,
            currency: input.plan.currency,
            cycle: input.plan.cycle
        },
        typedCode: input.promoCode,
        pendingSubscriptionId: input.pendingSubscriptionId,
        now: input.now
    });
    if (!preview) return null;
    return {
        codes: [...preview.codes],
        amount: preview.amountMinor,
        chargesLeft: preview.chargesLeft,
        later: toLaterSteps(preview.later),
        ...(preview.referral ? { referral: true } : {})
    };
}
