/**
 * @file mask-first-name.ts
 *
 * How a referee is named to anyone but themselves (HOS-3054 spec §7.5): the
 * first given name only. Never the email, never the surname. Shared by the Mi
 * Cuenta referrals list (HOS-3058) and the reward engine (HOS-3060).
 */

/** The longest name ever shown; anything longer is cut there. */
export const MASKED_FIRST_NAME_MAX_LENGTH = 30 as const;

/** Control, format (zero-width), unassigned and private-use characters. */
const INVISIBLE_CHARACTERS = /\p{C}/gu;

/** Any separator: ASCII whitespace (tabs and newlines too) and every `\p{Z}` space. */
const SEPARATORS = /[\s\p{Z}]+/gu;

/**
 * Reduces a stored first name to the first given name.
 *
 * - When ANY word of the value holds an `@`, the value is treated as an email
 *   typed into the field and yields `null`: an email is never shown, not even
 *   its first word.
 * - Every separator (`\p{Z}`, plus ASCII whitespace) splits words, and the
 *   invisible characters (`\p{C}`: controls, zero-width marks) are removed; only
 *   the first word is kept, so a compound value (`"María José"`, or a full
 *   name typed into the first-name field) never reveals more than one word.
 * - The word is cut at {@link MASKED_FIRST_NAME_MAX_LENGTH} characters.
 * - An empty result yields `null`.
 *
 * @param input.firstName - The stored `users.first_name`
 * @returns The `displayName` to show, or `null` when there is nothing safe to show
 */
export function maskFirstName(input: { readonly firstName: string | null | undefined }): {
    readonly displayName: string | null;
} {
    const raw = (input.firstName ?? '').normalize('NFC');
    if (raw.includes('@')) {
        return { displayName: null };
    }
    // Separators first, so a tab or newline (also `\p{C}`) splits words
    // instead of gluing them together when the invisible characters go.
    const words = raw
        .replace(SEPARATORS, ' ')
        .replace(INVISIBLE_CHARACTERS, '')
        .split(' ')
        .filter((word) => word.length > 0);
    const first = Array.from(words[0] ?? '')
        .slice(0, MASKED_FIRST_NAME_MAX_LENGTH)
        .join('');
    return { displayName: first.length > 0 ? first : null };
}

/**
 * Who a referrer mail names when the referee's name cannot be shown safely. The
 * payload requires a non-empty name, and service-core does not own `@repo/i18n`
 * (same precedent as `schedule-optout-link.ts`).
 */
export const ANONYMOUS_REFEREE: Readonly<Record<'es' | 'en' | 'pt', string>> = {
    es: 'Una persona',
    en: 'Someone',
    pt: 'Uma pessoa'
};

/**
 * Words of letters joined by one space, apostrophe or hyphen: nothing a link,
 * a domain, a number or an emoji can be written with.
 */
const MAILABLE_NAME = /^\p{L}+(?:[ '’-]\p{L}+)*$/u;

/**
 * The referee's name as a referrer mail may print it (HOS-3103 security review).
 *
 * The first name is typed by an anonymous visitor at signup, so a mail that
 * prints it would let anyone put text of their choosing (`evil.example`, a
 * phone number) into a Hospeda-branded mail to the referrer. The name is
 * masked first ({@link maskFirstName}), and the result is printed only when it
 * is made of letters (`\p{L}`) joined by single spaces, apostrophes or hyphens,
 * within {@link MASKED_FIRST_NAME_MAX_LENGTH} characters; anything else reads
 * as {@link ANONYMOUS_REFEREE}.
 *
 * @param input.firstName - The stored `users.first_name`
 * @param input.locale - The mail's locale, for the anonymous wording
 * @returns The `name` to put in the payload
 */
export function resolveRefereeMailName(input: {
    readonly firstName: string | null | undefined;
    readonly locale: 'es' | 'en' | 'pt';
}): { readonly name: string } {
    const { displayName } = maskFirstName({ firstName: input.firstName });
    const safe =
        displayName !== null &&
        Array.from(displayName).length <= MASKED_FIRST_NAME_MAX_LENGTH &&
        MAILABLE_NAME.test(displayName);
    return { name: safe ? displayName : ANONYMOUS_REFEREE[input.locale] };
}
