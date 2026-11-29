/**
 * Pure decision: does the next charge on a subscription card carry a promo
 * discount (HOS-2694)?
 *
 * The API composes live promotions into `nextCharge.amount`, while `plan.amount`
 * stays the list price. So a promo plus a lower next amount means the owner will
 * pay less than the normal price on that date. Nothing is inferred about the size
 * of the discount: the page only says it exists.
 */

/** The row fields the decision reads. */
export interface NextChargeDiscountInput {
    readonly row: {
        readonly promo: object | null;
        readonly plan: { readonly amount: number };
        readonly nextCharge: { readonly at: string; readonly amount: number } | null;
        readonly scheduledChange?: { readonly effectiveAt: string } | null;
    };
}

/**
 * Decide whether the next charge is a discounted one.
 *
 * Discounted means: a promo is live, a next charge exists, it is lower than the
 * list price, and no scheduled plan change has taken effect by the charge
 * instant (the API composes a change into the amount once
 * `chargeCreatedAt >= effectiveAt`, so a lower amount may then be the change).
 *
 * @param input - The subscription row.
 * @returns `true` when the card may say the next charge carries a discount.
 */
export function isNextChargeDiscounted({ row }: NextChargeDiscountInput): boolean {
    const { promo, nextCharge, plan, scheduledChange } = row;
    if (!promo || !nextCharge) return false;
    if (nextCharge.amount >= plan.amount) return false;
    if (scheduledChange && Date.parse(scheduledChange.effectiveAt) <= Date.parse(nextCharge.at)) {
        return false;
    }
    return true;
}
