/**
 * @file referee-discount.ts
 * @description Pure helpers that turn the referral discount offer (HOS-3104) into the localized
 * line shown on the plans, checkout and signup pages. Every number comes from the API offer:
 * nothing here knows a percentage or an amount.
 */
import type { RefereeDiscountOffer } from '@repo/schemas';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';

/** Where the line is shown: to a signed-in user (`notice`) or to an invited visitor (`invited`). */
export type RefereeDiscountVariant = 'notice' | 'invited';

/** What to hand to `t` / `tPlural` for one offer. */
export interface RefereeDiscountLine {
    readonly key: string;
    /** Present only for a limited run of charges: the key then has `_one` / `_other` forms. */
    readonly count: number | null;
    readonly params: Readonly<Record<string, string | number>>;
}

/** The discount as a person reads it: `20%`, or the formatted amount of a fixed one. */
export function formatRefereeDiscount({
    offer,
    locale
}: {
    readonly offer: RefereeDiscountOffer;
    readonly locale: SupportedLocale;
}): string {
    if (offer.discountKind === 'PERCENTAGE') return `${offer.value}%`;
    return formatPrice({
        amount: offer.value / 100,
        locale,
        showDecimals: offer.value % 100 !== 0
    });
}

/**
 * Resolve the translation key and params of the offer line, per how long the discount lasts.
 *
 * @param input.offer - The offer the API returned.
 * @param input.locale - Locale used to format a fixed amount.
 * @param input.variant - `notice` (signed in) or `invited` (signup landing).
 */
export function resolveRefereeDiscountLine({
    offer,
    locale,
    variant
}: {
    readonly offer: RefereeDiscountOffer;
    readonly locale: SupportedLocale;
    readonly variant: RefereeDiscountVariant;
}): RefereeDiscountLine {
    const base = `billing.referee.${variant}`;
    const discount = formatRefereeDiscount({ offer, locale });
    if (offer.durationKind === 'FOREVER') {
        return { key: `${base}.forever`, count: null, params: { discount } };
    }
    if (offer.durationKind === 'N_CHARGES' && offer.durationCharges !== null) {
        return {
            key: `${base}.nCharges`,
            count: offer.durationCharges,
            params: { discount, count: offer.durationCharges }
        };
    }
    return { key: `${base}.firstCharge`, count: null, params: { discount } };
}
