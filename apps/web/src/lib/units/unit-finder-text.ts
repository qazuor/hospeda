/**
 * @file unit-finder-text.ts
 * @description Dates and prices of the unit finder in words (HOS-55).
 */

import { createTranslations, type SupportedLocale, toRegionalLocaleTag } from '../i18n';
import type { UnitStay } from './search-carryover';

const ROOT = 'accommodations.units.finder.dates';

/**
 * Says a stay in words: "10 al 14 de enero". The days are read as written, never moved by the time
 * zone of the visitor. The year is there only when it is not the current one.
 *
 * @param input.stay - The stay.
 * @param input.locale - The language of the page.
 * @param input.now - Defaults to the current moment.
 */
export function describeStay({
    stay,
    locale,
    now = new Date()
}: {
    readonly stay: UnitStay;
    readonly locale: SupportedLocale;
    readonly now?: Date;
}): string {
    const { t } = createTranslations(locale);
    const [from, to] = [new Date(stay.checkIn), new Date(stay.checkOut)];
    const format = (date: Date, options: Intl.DateTimeFormatOptions): string =>
        new Intl.DateTimeFormat(toRegionalLocaleTag({ locale }), {
            ...options,
            timeZone: 'UTC'
        }).format(date);

    const isThisYear =
        from.getUTCFullYear() === to.getUTCFullYear() && to.getUTCFullYear() === now.getFullYear();
    if (isThisYear && from.getUTCMonth() === to.getUTCMonth()) {
        return t(`${ROOT}.sameMonth`, undefined, {
            from: from.getUTCDate(),
            to: to.getUTCDate(),
            month: format(from, { month: 'long' })
        });
    }
    const day: Intl.DateTimeFormatOptions = {
        day: 'numeric',
        month: 'long',
        ...(isThisYear ? {} : { year: 'numeric' })
    };
    return t(`${ROOT}.range`, undefined, { from: format(from, day), to: format(to, day) });
}

/**
 * Builds the price format of the finder: cents only when there are some.
 *
 * @param input.currency - The currency of the listing.
 * @param input.locale - The language of the page.
 */
export function createFinderMoneyFormat({
    currency,
    locale
}: {
    readonly currency: string;
    readonly locale: SupportedLocale;
}): Intl.NumberFormat {
    return new Intl.NumberFormat(toRegionalLocaleTag({ locale }), {
        style: 'currency',
        currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
    });
}
