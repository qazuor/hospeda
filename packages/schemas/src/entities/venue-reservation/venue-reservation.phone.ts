/**
 * @file venue-reservation.phone.ts
 * @description Phone normalisation to E.164 for venue reservations (HOS-2275).
 */

/** E.164: a `+`, a first digit 1-9, and at most 14 more digits (15 in total). */
const E164_REGEX = /^\+[1-9]\d{7,14}$/;

/** Characters people type between the digits of a phone number. */
const PHONE_SEPARATORS = /[\s\-().]/g;

/**
 * Normalises a typed phone number to E.164, or returns `null` when it cannot.
 *
 * The number MUST carry its country code: a leading `+`, or the international
 * prefix `00` (rewritten to `+`). Separators (spaces, dashes, dots, parentheses)
 * are dropped. No country is ever guessed, because a wrong guess stores a
 * number nobody can call, and the venue only gets one chance to ring it.
 *
 * @param input - The phone as typed.
 * @returns The E.164 string (for example `+5493442123456`), or `null`.
 *
 * @example
 * ```ts
 * normalizeVenueReservationPhone({ input: '+54 9 3442 12-3456' }); // '+5493442123456'
 * normalizeVenueReservationPhone({ input: '0034 600 123 456' }); // '+34600123456'
 * normalizeVenueReservationPhone({ input: '3442 123456' }); // null (no country code)
 * ```
 */
export function normalizeVenueReservationPhone({
    input
}: {
    readonly input: string;
}): string | null {
    const compact = input.trim().replace(PHONE_SEPARATORS, '');
    const withPlus = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
    return E164_REGEX.test(withPlus) ? withPlus : null;
}
