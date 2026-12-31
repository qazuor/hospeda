/**
 * @file pin-address.ts
 * @description Decides whether the address of a map pin is worth suggesting over
 * what the owner typed (HOS-4567: suggest, never overwrite).
 */
import { normalizeStreet } from './location-key';

/** An address proposed for the typed fields. */
export interface PinAddressSuggestion {
    /** Value for the street field. */
    readonly street: string;
    /** Value for the number field; absent when the geocoder returned none. */
    readonly number?: string;
    /** «Street number», for the notice. */
    readonly label: string;
}

/** Comparable street: no accents, case, punctuation or a leading «Calle». */
function comparableStreet(street: string): string {
    return normalizeStreet(street).replace(/^calle (?=\D)/, '');
}

/** Comparable number: no case, spaces or punctuation. */
function comparableNumber(value: string): string {
    return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Compares the geocoded address of a pin with the typed one.
 *
 * @param input.typed - What the fields hold. Leave `number` undefined when the
 * form has a single address field holding both.
 * @param input.found - What the reverse geocoder returned for the pin.
 * @returns The suggestion, or `null` when there is no street to offer or the
 * typed address already matches. A missing geocoded number is not a difference.
 */
export function resolvePinAddressSuggestion({
    typed,
    found
}: {
    readonly typed: { readonly street?: string; readonly number?: string };
    readonly found: { readonly street?: string; readonly number?: string };
}): PinAddressSuggestion | null {
    const street = found.street?.trim();
    if (!street) return null;
    const number = found.number?.trim() || undefined;
    const label = number ? `${street} ${number}` : street;
    const typedStreet = comparableStreet(typed.street ?? '');

    if (typed.number === undefined) {
        const wanted = comparableStreet(label);
        const matches = typedStreet === wanted || typedStreet.startsWith(`${wanted} `);
        return matches ? null : { street: label, label };
    }

    const sameStreet = typedStreet === comparableStreet(street);
    const sameNumber = !number || comparableNumber(typed.number) === comparableNumber(number);
    return sameStreet && sameNumber ? null : { street, ...(number ? { number } : {}), label };
}
