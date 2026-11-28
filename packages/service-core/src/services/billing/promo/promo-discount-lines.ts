import type { PromoDiscount } from './promo-composition.js';

/** A promo to split the discount over, with the code the receipt prints. */
export interface PromoDiscountLineInput extends PromoDiscount {
    readonly code: string;
}

/** One promo's share of the discount, in minor units. */
export interface PromoDiscountLine extends PromoDiscountLineInput {
    readonly amountMinor: number;
}

/**
 * HOS-2687: splits the discount of a composed promo price into one line per
 * promo, so a receipt can print each code with its own amount.
 *
 * Follows {@link composePromoAmount} step by step (every percentage first, in
 * input order, then every fixed amount, in input order) and assigns each
 * promo the difference between the rounded-down running price before and
 * after it:
 *
 * - a percentage takes `floor(running before) - floor(running after)`, where the
 *   running price is kept as an exact fraction, so the rounding happens once
 *   overall, exactly like the composition;
 * - a fixed amount takes its value, capped at what is left (the price never
 *   goes below zero).
 *
 * The lines telescope: they always add up to `listAmountMinor - totalMinor`,
 * and `totalMinor` always equals `composePromoAmount(...)`. Lines come back in
 * INPUT order (the redemption order the caller passes), not composition order.
 *
 * 100000 minor units with 20% then a fixed 10000 is 20000 + 10000, total
 * 70000; 9999 with 15% and 10% is 1500 + 850, total 7649 (unrounded 7649.235).
 *
 * @param input.listAmountMinor - Price before discounts, a non-negative integer.
 * @param input.promos - The promos applied to this charge, in redemption order.
 * @returns The discounted total and one line per promo.
 */
export function allocatePromoDiscountLines(input: {
    readonly listAmountMinor: number;
    readonly promos: readonly PromoDiscountLineInput[];
}): { readonly totalMinor: number; readonly lines: readonly PromoDiscountLine[] } {
    const { listAmountMinor, promos } = input;
    if (!Number.isSafeInteger(listAmountMinor) || listAmountMinor < 0)
        throw new RangeError('List amount must be a non-negative safe integer');

    const amounts = new Array<bigint>(promos.length).fill(0n);
    let numerator = BigInt(listAmountMinor);
    let denominator = 1n;
    let running = numerator;
    promos.forEach((promo, index) => {
        if (promo.discountKind !== 'PERCENTAGE') return;
        if (!Number.isSafeInteger(promo.value) || promo.value < 1 || promo.value > 100)
            throw new RangeError('Percentage must be an integer between 1 and 100');
        numerator *= BigInt(100 - promo.value);
        denominator *= 100n;
        const after = numerator / denominator;
        amounts[index] = running - after;
        running = after;
    });
    promos.forEach((promo, index) => {
        if (promo.discountKind !== 'FIXED') return;
        if (!Number.isSafeInteger(promo.value) || promo.value < 1)
            throw new RangeError('Fixed discount must be a positive integer');
        const value = BigInt(promo.value);
        const taken = value < running ? value : running;
        amounts[index] = taken;
        running -= taken;
    });

    return {
        totalMinor: Number(running),
        lines: promos.map((promo, index) => ({
            code: promo.code,
            discountKind: promo.discountKind,
            value: promo.value,
            amountMinor: Number(amounts[index])
        }))
    };
}
