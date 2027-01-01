import { z } from 'zod';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations, toRegionalLocaleTag } from '@/lib/i18n';

/** Public price in major units, or null for a listing without a price section. */
export const listingContactPriceSchema = z
    .object({
        amount: z.number().nonnegative().nullable(),
        currency: z
            .string()
            .regex(/^[A-Z]{3}$/i)
            .nullable(),
        unitLabelKey: z.string().min(1).nullable(),
        onRequest: z.boolean(),
        /** The amount is the lowest one: a complex or hotel (HOS-55). */
        isFrom: z.boolean().optional()
    })
    .readonly()
    .nullable();

/** Public price shared by the bar, panel, and mobile summary. */
export type ListingContactPrice = z.infer<typeof listingContactPriceSchema>;

/** Display fallback for accommodation prices whose currency is missing. */
export const DEFAULT_ACCOMMODATION_CURRENCY = 'ARS';

/**
 * Display form of a public price. `onRequest` marks the «Consultar precio» label,
 * which callers may render lighter than a real amount (HOS-2607, action bar).
 */
export interface ListingContactPriceDisplay {
    readonly amount: string;
    readonly unit?: string;
    readonly onRequest?: true;
}

/**
 * Whether a price alert can be offered for a listing with this public price.
 * A listing shown as «Precio a consultar» (no price, zero, or flagged `onRequest`)
 * has nothing to drop, and the API refuses the subscription, so the control must
 * not be offered to any viewer kind (HOS-2671).
 */
export function canOfferPriceAlert({ price }: { readonly price: ListingContactPrice }): boolean {
    return hasListingPrice({ price });
}

/**
 * The single answer to «does this listing have a price to show?» (HOS-2964).
 * Missing, zero, non-finite or `onRequest` prices are not prices. Every surface
 * (price card, sticky bar, mobile dock, price alert) derives from this, so a
 * listing never shows a price next to a «Pedir precio» button, nor a «Consultar
 * precio» label next to a «Consultar» button.
 */
export function hasListingPrice({ price }: { readonly price?: ListingContactPrice }): boolean {
    if (!price || price.onRequest) return false;
    return price.amount !== null && Number.isFinite(price.amount) && price.amount > 0;
}

/**
 * Whether the price card has something to show as its price: a real amount or a
 * venue price-range label. When it does not, the «Pedir precio» button is the
 * card's only invitation to ask.
 */
export function hasPriceCardPrice({
    price,
    rangeLabel
}: {
    readonly price?: ListingContactPrice;
    readonly rangeLabel?: string | null;
}): boolean {
    return Boolean(rangeLabel) || hasListingPrice({ price });
}

/** Formats the public nightly price using the same currency fallback as the sidebar. */
export function getListingContactPrice({
    price,
    locale
}: {
    readonly price: ListingContactPrice;
    readonly locale: SupportedLocale;
}): ListingContactPriceDisplay | null {
    if (!price) return null;
    const { t } = createTranslations(locale);
    if (price.onRequest || price.amount === null) {
        return {
            amount: t('accommodations.detail.listingContact.bar.priceOnRequest'),
            onRequest: true
        };
    }
    const amount = new Intl.NumberFormat(toRegionalLocaleTag({ locale }), {
        style: 'currency',
        currency: price.currency ?? DEFAULT_ACCOMMODATION_CURRENCY,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
    }).format(price.amount);
    return { amount, unit: price.unitLabelKey ? t(price.unitLabelKey) : undefined };
}

/**
 * The amount as the panel and the section tabs word it: "From X" when it is only the lowest price
 * of the listing. The price card and the mobile bar write their own "From".
 */
export function getListingContactAmountLabel({
    price,
    display,
    locale
}: {
    readonly price: ListingContactPrice;
    readonly display: ListingContactPriceDisplay;
    readonly locale: SupportedLocale;
}): string {
    if (!price?.isFrom || display.onRequest) return display.amount;
    const { t } = createTranslations(locale);
    return t('accommodations.detail.listingContact.summary.fromPrice', undefined, {
        amount: display.amount
    });
}

/** Resolves a detail card title without treating missing, zero or invalid amounts as prices. */
export function getListingPriceCardDisplay({
    price,
    locale,
    rangeLabel,
    hostReply = false
}: {
    readonly price?: ListingContactPrice;
    readonly locale: SupportedLocale;
    readonly rangeLabel?: string | null;
    readonly hostReply?: boolean;
}): { readonly title: string; readonly unit?: string; readonly note?: string } {
    const { t } = createTranslations(locale);
    if (rangeLabel) return { title: rangeLabel };
    if (hasListingPrice({ price })) {
        const display = getListingContactPrice({ price: price ?? null, locale });
        if (display && !display.onRequest) {
            return {
                title: t('accommodations.detail.listingContact.summary.fromPrice', undefined, {
                    amount: display.amount
                }),
                unit: display.unit
            };
        }
    }
    return {
        title: t('accommodations.detail.listingContact.summary.priceOnRequest'),
        note: hostReply ? t('accommodations.detail.listingContact.summary.hostReply') : undefined
    };
}

/** What the price card renders. A `null` title means no heading is drawn at all. */
export interface PriceCardView {
    readonly title: string | null;
    readonly unit?: string;
    readonly note?: string;
}

/**
 * The price card's content (HOS-2964). With a price (or a venue range) it is the
 * price. Without one the card never draws «Precio a consultar» next to the
 * action, whatever the action is: the button (Pedir precio, Escribir un email,
 * Llamar) is the single invitation, and no note repeats it (the accommodation reply expectation is not a repeat). Only a card with no
 * channel at all keeps that text, so it is not empty.
 */
export function resolvePriceCardView({
    price,
    locale,
    rangeLabel,
    actionKind,
    hostReply = false
}: {
    readonly price?: ListingContactPrice;
    readonly locale: SupportedLocale;
    readonly rangeLabel?: string | null;
    readonly actionKind: string;
    /** Accommodation: the host answers an inquiry with the price (CARD-026). */
    readonly hostReply?: boolean;
}): PriceCardView {
    if (hasPriceCardPrice({ price, rangeLabel })) {
        const { title, unit } = getListingPriceCardDisplay({ price, locale, rangeLabel });
        return { title, unit };
    }
    if (actionKind === 'inquire' && hostReply) {
        const { t } = createTranslations(locale);
        return { title: null, note: t('accommodations.detail.listingContact.summary.hostReply') };
    }
    if (actionKind !== 'none') return { title: null };
    return { title: getListingPriceCardDisplay({ price, locale }).title };
}
