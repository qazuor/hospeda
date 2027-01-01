/**
 * @file unit-inquiry-addition.ts
 * @description What a complex's contact panel adds to a message that joins an existing conversation
 * (HOS-55). The server keeps the dates, people and units of the first inquiry, so the host only
 * learns about the new ones from the text.
 */

import { createTranslations, type SupportedLocale } from '../i18n';
import {
    buildInquiryMessage,
    describeInquiryDates
} from '../listing-contact/build-inquiry-message';

/**
 * Words what is chosen: `2 cabañas "Cabaña Coral", 8 personas, del 10/1 al 14/1.`
 *
 * @param input.checkIn - Arrival, only while it is valid.
 * @param input.checkOut - Departure, only while it is valid.
 * @param input.guests - Party size, only while it is valid.
 * @param input.units - The units in words, or `null` for the whole place.
 * @param input.editedMessage - The visitor's text, or `undefined` while it is the generated one.
 * @param input.locale - The language of the page.
 * @returns The addition, or `null` when nothing is chosen or the message already says it: it is the
 * generated one, or still has all of it.
 */
export function buildUnitInquiryAddition({
    checkIn,
    checkOut,
    guests,
    units,
    editedMessage,
    locale
}: {
    readonly checkIn?: string;
    readonly checkOut?: string;
    readonly guests: number | undefined;
    readonly units: string | null;
    readonly editedMessage: string | undefined;
    readonly locale: SupportedLocale;
}): string | null {
    if (editedMessage === undefined) return null;
    const parts = [
        units,
        guests && createTranslations(locale).tPlural('accommodations.units.finder.guests', guests),
        describeInquiryDates({ checkIn, checkOut, locale })
    ].filter(Boolean);
    if (parts.length === 0) return null;
    const { message } = buildInquiryMessage({ locale, checkIn, checkOut, guests, units });
    return message && editedMessage.includes(message) ? null : `${parts.join(', ')}.`;
}
