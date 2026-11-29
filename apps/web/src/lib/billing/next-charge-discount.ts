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
        readonly promo: { readonly endsAt: string | null } | null;
        readonly plan: { readonly amount: number };
        readonly nextCharge: { readonly at: string; readonly amount: number } | null;
        readonly scheduledChange?: { readonly effectiveAt: string } | null;
    };
}

/** What the card must say when the next charge is discounted. */
export interface NextChargeDiscount {
    /** When the discount stops, or `null` when the promo has no end date. */
    readonly endsAt: string | null;
}

/**
 * True when both ISO instants fall on the same calendar day (UTC date part).
 */
function sameDay({ a, b }: { readonly a: string; readonly b: string }): boolean {
    return a.slice(0, 10) === b.slice(0, 10);
}

/**
 * Decide whether the next charge is a discounted one.
 *
 * Discounted means: a promo is live, a next charge exists, it is lower than the
 * list price, and that lower amount is not explained by a scheduled plan change
 * taking effect on the same day as the charge.
 *
 * @param input - The subscription row.
 * @returns The discount facts, or `null` when the card must not claim a discount.
 */
export function resolveNextChargeDiscount({
    row
}: NextChargeDiscountInput): NextChargeDiscount | null {
    const { promo, nextCharge, plan, scheduledChange } = row;
    if (!promo || !nextCharge) return null;
    if (nextCharge.amount >= plan.amount) return null;
    if (scheduledChange && sameDay({ a: scheduledChange.effectiveAt, b: nextCharge.at })) {
        return null;
    }
    return { endsAt: promo.endsAt };
}
