/**
 * WhatsApp phone normalization (HOS-2185 T-019).
 *
 * Linking compares the number the owner typed with the `wa_id` Meta reports,
 * so both must reduce to one canonical E.164 form. Argentine mobiles are
 * written in many ways (`+54 9 11 …`, `011 15 …`, `54 11 15 …`); all of them
 * become `+549<area><number>`, where area + number is always 10 digits.
 *
 * Measured on staging (06/12/2026, HOS-2798): Meta's `wa_id` for an Argentine
 * mobile is `549<area><number>`, the canonical form without `+`. A test number's
 * allow list only matches the `54<area>15<number>` form, so the client retries
 * with {@link allowListRecipientVariants} when a send answers `131030`. Whether a
 * production number accepts `549…` directly is still unverified.
 *
 * @module whatsapp/channel/phone
 */

/** Argentina's country code. */
const AR_COUNTRY_CODE = '54';

/** Digits in an Argentine national significant number (area + subscriber). */
const AR_NATIONAL_LENGTH = 10;

/** Shortest and longest digit count accepted for a non-Argentine E.164 number. */
const MIN_E164_DIGITS = 8;
const MAX_E164_DIGITS = 15;

/** Thrown when a value cannot be read as a WhatsApp phone number. */
export class InvalidWhatsAppPhoneError extends Error {
    /**
     * @param input - Why the value was rejected (never echoes the raw value).
     */
    constructor(input: { readonly reason: string }) {
        super(`Invalid WhatsApp phone number: ${input.reason}`);
        this.name = 'InvalidWhatsAppPhoneError';
    }
}

/**
 * Removes the mobile `15` prefix that follows the area code.
 *
 * Argentine area codes are 2, 3 or 4 digits, so a 12-digit national number
 * with `15` inserted has it at index 2, 3 or 4. At most one position can hold
 * `15` (two overlapping positions would need the same digit to be 1 and 5), so
 * the match is unambiguous.
 */
const stripMobilePrefix = (national: string): string | null => {
    for (const areaLength of [2, 3, 4]) {
        if (national.slice(areaLength, areaLength + 2) === '15') {
            return national.slice(0, areaLength) + national.slice(areaLength + 2);
        }
    }
    return null;
};

/** Normalizes the digits that follow `54` (or a national number). */
const normalizeArgentineNational = (afterCountry: string): string => {
    let national = afterCountry;
    if (national.startsWith('9')) {
        national = national.slice(1);
    }
    if (national.startsWith('0')) {
        national = national.slice(1);
    }
    if (national.length === AR_NATIONAL_LENGTH + 2) {
        const stripped = stripMobilePrefix(national);
        if (stripped !== null) {
            national = stripped;
        }
    }
    if (national.length !== AR_NATIONAL_LENGTH) {
        throw new InvalidWhatsAppPhoneError({ reason: 'wrong length for an Argentine number' });
    }
    return `+${AR_COUNTRY_CODE}9${national}`;
};

/**
 * Reduces a phone number to its canonical E.164 form.
 *
 * - Argentine numbers (with `54`, with `0054`, national with a trunk `0`, or a
 *   bare 10-digit number) become `+549<area><number>`: the mobile `9` is
 *   added, the trunk `0` and the `15` prefix are removed.
 * - Any other number with a country code passes through as `+<digits>`.
 *
 * Idempotent: normalizing a canonical number returns it unchanged.
 *
 * @param input - The number as typed or as reported by Meta.
 * @returns The canonical E.164 number.
 * @throws {InvalidWhatsAppPhoneError} When the value has no usable digits or
 *   the wrong length.
 */
export function normalizeWhatsAppPhone(input: { readonly raw: string }): { readonly e164: string } {
    const trimmed = input.raw.trim();
    const hasPlus = trimmed.startsWith('+');
    let digits = trimmed.replace(/\D/g, '');
    if (digits.length === 0) {
        throw new InvalidWhatsAppPhoneError({ reason: 'no digits' });
    }
    if (!hasPlus && digits.startsWith('00')) {
        digits = digits.slice(2);
    }

    // Argentine area codes start with 1, 2 or 3, so a national number never
    // starts with `54`: any value that does carries the country code.
    if (digits.startsWith(AR_COUNTRY_CODE)) {
        return { e164: normalizeArgentineNational(digits.slice(AR_COUNTRY_CODE.length)) };
    }
    if (!hasPlus && (digits.startsWith('0') || digits.length === AR_NATIONAL_LENGTH)) {
        return { e164: normalizeArgentineNational(digits) };
    }
    if (digits.length < MIN_E164_DIGITS || digits.length > MAX_E164_DIGITS) {
        throw new InvalidWhatsAppPhoneError({ reason: 'wrong length' });
    }
    return { e164: `+${digits}` };
}

/**
 * Returns the recipient form for the Graph API `to` field.
 *
 * Today the canonical number without `+`. If Meta rejects that form for
 * Argentine numbers on staging, adjust it here and only here.
 *
 * @param input - A canonical number from {@link normalizeWhatsAppPhone}.
 * @returns The value to send as `to`.
 */
export function toGraphRecipient(input: { readonly e164: string }): string {
    return input.e164.replace(/^\+/, '');
}

/** A Graph-form Argentine mobile: `549` plus the 10-digit national number. */
const AR_MOBILE_RECIPIENT = /^549(\d{10})$/;

/**
 * Returns the `54 <area> 15 <number>` forms of an Argentine mobile recipient,
 * one per possible area-code length (2, 3 and 4 digits), for the test-number
 * allow-list retry in the client (HOS-2798).
 *
 * Measured on staging, 06/12/2026: a Meta test number answers `131030`
 * ("recipient not in allowed list") for `549<area><number>` and for
 * `54<area><number>`, even when the allow list holds that very number. Only the
 * `54<area>15<number>` form matches, and Meta resolves it to the same `wa_id`.
 * The area-code length cannot be read from the digits alone (a `3435…` prefix is
 * Paraná 343 or Nogoyá 3435 depending on the subscriber range), so every length
 * is offered and Meta picks. A wrong variant should resolve to another `wa_id`,
 * which is not on the allow list either, so it is expected to fail without
 * delivering (inferred from how the allow list works, not measured).
 *
 * @param input - A recipient in the Graph form from {@link toGraphRecipient}.
 * @returns The variants to try in order, or an empty list for any recipient
 *   that is not an Argentine mobile.
 */
export function allowListRecipientVariants(input: {
    readonly recipient: string;
}): readonly string[] {
    const match = AR_MOBILE_RECIPIENT.exec(input.recipient);
    const national = match?.[1];
    if (national === undefined) return [];
    return [2, 3, 4].map(
        (areaLength) =>
            `${AR_COUNTRY_CODE}${national.slice(0, areaLength)}15${national.slice(areaLength)}`
    );
}
