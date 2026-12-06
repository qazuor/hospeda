/**
 * Phone display helpers.
 *
 * Server-side only by design: it pulls in `libphonenumber-js` metadata, so it is
 * NOT re-exported from the package barrel. Import it as `@repo/utils/phone` from
 * Astro frontmatter or other server code, never from a React island.
 *
 * @module utils/phone
 */
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

/**
 * Formats an Argentine phone for display, e.g. `+543442000000` becomes
 * `+54 3442 00-0000`. Only the text changes; build `tel:` links from the
 * original value. Takes an object and returns a string (RO-RO on input only).
 *
 * The area code is resolved by libphonenumber's Argentine metadata (it depends on
 * the subscriber range, e.g. `+543435431234` is Parana `343` and `+543435451234`
 * is Nogoya `3435`), never by a hand-kept table.
 *
 * @param params - `phone`: the stored number, any separators allowed.
 * @returns The readable international form, or `phone` unchanged when it is not a
 *   `+54` number or the library cannot parse it as a valid one.
 */
export function formatArgentinePhone({ phone }: { readonly phone: string }): string {
    if (!/^\+54/.test(phone.replace(/[\s().-]/g, ''))) return phone;
    const parsed = parsePhoneNumberFromString(phone, 'AR');
    if (!parsed || parsed.country !== 'AR' || !parsed.isValid()) return phone;
    // `+54 343 543 1234` -> `+54 343 543-1234`: the last group is joined with a dash.
    return parsed.formatInternational().replace(/ (\d+)$/, '-$1');
}
