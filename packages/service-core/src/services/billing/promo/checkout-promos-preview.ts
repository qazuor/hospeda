import { type DrizzleClient, getDb } from '@repo/db';
import { type CheckoutOption, runCheckoutPromos } from './checkout-promos.js';
import { composePromoSchedule, type PromoScheduleStep } from './promo-composition.js';

/** What the checkout will charge first once its promos are attached (HOS-3143). */
export interface CheckoutPromoPreview {
    /** Codes of the promos the attempt would hold, in the order they are attached. */
    readonly codes: readonly string[];
    /** First charge in minor units: the list amount with every promo composed in. */
    readonly amountMinor: number;
    /** Charges the discount covers (the shortest of the promos); `null` when it lasts forever. */
    readonly chargesLeft: number | null;
    /**
     * What later charges cost, one step per point where a promo ends (`composePromoSchedule`).
     * The last step holds from then on. Empty when no promo ends.
     */
    readonly later: readonly PromoScheduleStep[];
    /** True when the referral program's referee discount is one of the promos. */
    readonly referral: boolean;
}

/**
 * HOS-3143: what a NEW checkout attempt of this option would charge first, before
 * it exists. It runs the very rules `attachCheckoutPromos` runs at checkout
 * (carried codes, the referee discount on a monthly plan, the typed code, the
 * combination rule and the provider floor) in `PREVIEW` mode, so nothing is
 * written, and composes the amount with `composePromoAmount`, the same
 * arithmetic the authorization amount uses, and what every later charge costs
 * while the promos run out (`composePromoSchedule`). The checkout summary shows this
 * instead of the list price, so it never disagrees with Mercado Pago.
 *
 * Runs in its own transaction (the carry read locks the user's redemption rows
 * `FOR UPDATE` for its duration) unless one is given.
 *
 * @param input.userId - The buyer
 * @param input.vertical - The vertical of the option
 * @param input.option - The billing option (list amount, currency, cycle)
 * @param input.typedCode - A code typed at checkout, judged like the checkout judges it
 * @param input.now - The checkout instant
 * @param input.pendingSubscriptionId - The pending row of this option S1 would keep or
 *   replace (a replacement carries its unused promos), so they are composed in too
 * @param input.tx - Optional transaction
 * @returns The preview, or `null` when no promo would apply
 * @throws ServiceError for the typed code, with the same reasons `attachCheckoutPromos` uses
 */
export async function previewCheckoutPromos(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly option: CheckoutOption;
    readonly typedCode?: string;
    readonly now: Date;
    /** The pending row of this option the checkout would keep or replace; its promos count. */
    readonly pendingSubscriptionId?: string | null;
    readonly tx?: DrizzleClient;
}): Promise<CheckoutPromoPreview | null> {
    const run = async (tx: DrizzleClient): Promise<CheckoutPromoPreview | null> => {
        const { composed } = await runCheckoutPromos({
            tx,
            userId: input.userId,
            subscriptionId: input.pendingSubscriptionId ?? null,
            vertical: input.vertical,
            option: input.option,
            typedCode: input.typedCode,
            now: input.now,
            mode: 'PREVIEW'
        });
        if (composed.length === 0) return null;
        const { amountMinor, chargesLeft, later } = composePromoSchedule({
            listAmountMinor: input.option.amount,
            promos: composed.map(({ discountKind, value, charges }) => ({
                discountKind,
                value,
                charges
            }))
        });
        return {
            codes: composed.map((promo) => promo.code),
            amountMinor,
            chargesLeft,
            later,
            referral: composed.some((promo) => promo.referral)
        };
    };
    return input.tx ? run(input.tx) : getDb().transaction(run);
}
