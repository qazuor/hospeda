import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';

/** A discount applied to an anchored list amount, expressed in minor units. */
export interface PromoDiscount {
    readonly discountKind: 'PERCENTAGE' | 'FIXED';
    readonly value: number;
}

function invalidInput(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'Promo composition input is invalid',
        undefined,
        'PROMO_COMPOSITION_INVALID_INPUT'
    );
}

/**
 * AC:B9b:1 composes every percentage before every fixed discount and rounds
 * down once. ARS 1,000 with 20% and ARS 100 is 700, never 720; ARS 9,999
 * with 15% and 10% is ARS 7,649.23. This is the ONE place promo arithmetic
 * lives; the redeeming writer, S30 and the sweep must all call it (B/14 §1.2).
 *
 * @throws {ServiceError} When the list amount or a discount is invalid.
 */
export function composePromoAmount(input: {
    readonly listAmountMinor: number;
    readonly promos: readonly PromoDiscount[];
}): { readonly amountMinor: number } {
    const { listAmountMinor, promos } = input;
    if (!Number.isSafeInteger(listAmountMinor) || listAmountMinor < 0) throw invalidInput();

    let numerator = BigInt(listAmountMinor);
    let denominator = 1n;
    let fixedTotal = 0n;
    for (const promo of promos) {
        if (promo.discountKind === 'PERCENTAGE') {
            if (!Number.isSafeInteger(promo.value) || promo.value < 1 || promo.value > 100)
                throw invalidInput();
            numerator *= BigInt(100 - promo.value);
            denominator *= 100n;
        } else if (promo.discountKind === 'FIXED') {
            if (!Number.isSafeInteger(promo.value) || promo.value < 1) throw invalidInput();
            fixedTotal += BigInt(promo.value);
        } else {
            throw invalidInput();
        }
    }

    const composed = numerator / denominator - fixedTotal;
    const amountMinor = composed > 0n ? composed : 0n;
    if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw invalidInput();
    return { amountMinor: Number(amountMinor) };
}

/** A promo with the charges it still covers; `charges: null` lasts forever. */
export interface ScheduledPromoDiscount extends PromoDiscount {
    readonly charges: number | null;
}

/** One step of a promo schedule after the first charges: from which charge, and how much. */
export interface PromoScheduleStep {
    /** The 1-based charge from which this amount applies. */
    readonly fromCharge: number;
    readonly amountMinor: number;
}

/**
 * HOS-3143: what each charge costs while a set of promos runs out, so a checkout never
 * says "list price" while the provider still charges a discount. Promos of different
 * lengths stack (20% for 1 charge plus 10% for 3), and a FOREVER promo never ends.
 *
 * Every amount comes from `composePromoAmount` over the promos still live at that
 * charge, so the schedule cannot disagree with the authorization amount.
 *
 * @returns `amountMinor` for the first charges, `chargesLeft` (how many charges that
 *   amount covers, `null` when no promo ends) and `later`: one step per point where a
 *   promo ends, in charge order. The last step holds from then on: the list amount when
 *   every promo is finite, the FOREVER promos' amount otherwise.
 * @throws {ServiceError} When the list amount or a discount is invalid.
 */
export function composePromoSchedule(input: {
    readonly listAmountMinor: number;
    readonly promos: readonly ScheduledPromoDiscount[];
}): {
    readonly amountMinor: number;
    readonly chargesLeft: number | null;
    readonly later: readonly PromoScheduleStep[];
} {
    const { listAmountMinor, promos } = input;
    const liveAfter = (charges: number) =>
        promos.filter((promo) => promo.charges === null || promo.charges > charges);
    const ends = [
        ...new Set(promos.flatMap((promo) => (promo.charges === null ? [] : [promo.charges])))
    ].sort((a, b) => a - b);
    const { amountMinor } = composePromoAmount({ listAmountMinor, promos });
    const later = ends.map((end) => ({
        fromCharge: end + 1,
        amountMinor: composePromoAmount({ listAmountMinor, promos: liveAfter(end) }).amountMinor
    }));
    return { amountMinor, chargesLeft: ends[0] ?? null, later };
}
