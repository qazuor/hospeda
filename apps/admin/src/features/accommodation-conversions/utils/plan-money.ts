/**
 * The prices of a conversion plan (HOS-55, U13.14): what the admin types is in units of the
 * currency, and the plan holds centavos. Pure.
 */
import {
    type ConversionPlan,
    isUnclearFormNumber,
    type PriceCurrencyEnum,
    parseFormNumber,
    pesosToMinor,
    UNIT_GROUP_MAX_PRICE_MINOR
} from '@repo/schemas';
import { UNIT_FORM_LOCALE } from '@/features/accommodations/utils/unit-errors';
import type { ConversionFacts } from './conversion-facts';

/** What is wrong with a typed price, by the name of its text. */
export type PriceProblem = 'required' | 'unclear' | 'invalid' | 'notPositive' | 'tooHigh';

/** Reads a typed price. It never guesses: «15,000» is not read. */
export function readPriceMinor(
    text: string
):
    | { readonly ok: true; readonly priceMinor: number }
    | { readonly ok: false; readonly problem: PriceProblem } {
    const locale = UNIT_FORM_LOCALE;
    const value = parseFormNumber({ text, locale });
    if (value === null) return { ok: false, problem: 'required' };
    if (Number.isNaN(value)) {
        return {
            ok: false,
            problem: isUnclearFormNumber({ text, locale }) ? 'unclear' : 'invalid'
        };
    }
    if (value <= 0) return { ok: false, problem: 'notPositive' };
    // Checked before converting: far above the maximum the conversion throws.
    if (value > UNIT_GROUP_MAX_PRICE_MINOR / 100) return { ok: false, problem: 'tooHigh' };
    return { ok: true, priceMinor: pesosToMinor(value) };
}

/** Writes centavos so that {@link readPriceMinor} reads the same ones. */
export function writePriceMinor(priceMinor: number | null): string {
    return priceMinor === null ? '' : String(priceMinor / 100).replace('.', ',');
}

/** The prices of the listings next to the currency they all need. */
export interface ConversionCurrency {
    /** The one of the listing that stays, or the first there is. */
    readonly currency: PriceCurrencyEnum;
    /** Listings whose price is in another one and has no correction that settles it. */
    readonly mismatchedIds: readonly string[];
}

/**
 * Finds the common currency and who is out of it. A listing without a price has no currency.
 *
 * @param input.plan - The plan being edited
 * @param input.existingCurrency - The one of a target that already is a complex or hotel
 */
export function readConversionCurrency({
    plan,
    facts,
    existingCurrency
}: {
    readonly plan: ConversionPlan;
    readonly facts: ConversionFacts;
    readonly existingCurrency: PriceCurrencyEnum | null;
}): ConversionCurrency {
    const priced = [...facts.listings].flatMap(([id, { group }]) =>
        group.priceMinor === null ? [] : [{ id, currency: group.currency }]
    );
    const currency =
        existingCurrency ??
        priced.find(({ id }) => id === facts.targetId)?.currency ??
        priced[0]?.currency ??
        facts.proposal.groups[0]?.currency;
    if (!currency) throw new Error('A proposal without groups has no currency');

    const corrected = new Map(
        plan.priceCorrections.map((one) => [one.listingId as string, one.currency])
    );
    const inGroups = plan.groups.flatMap((group) =>
        group.priceMinor === null ? [] : [{ id: group.sourceListingId, currency: group.currency }]
    );
    const mismatched = [...priced, ...inGroups].filter(
        ({ id, currency: own }) => (corrected.get(id) ?? own) !== currency
    );
    const stale = [...corrected].filter(([, own]) => own !== currency).map(([id]) => id);
    return { currency, mismatchedIds: [...new Set([...mismatched.map(({ id }) => id), ...stale])] };
}
