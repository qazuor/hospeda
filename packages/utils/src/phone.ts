/**
 * Phone display helpers.
 *
 * @module utils/phone
 */

/**
 * Area codes of 3 digits in the Argentine numbering plan (ENACOM, Plan
 * Fundamental de Numeración Nacional). The plan is prefix-free: no 4-digit area
 * code starts with one of these, and the only 2-digit code is `11`. So the
 * length of any other `2xx`/`3xx` code is 4, and a longest-match against this set
 * is enough: `2966` (Río Gallegos) is NOT `296`, which is not in the set.
 * Transcribed by hand (no phone library in the monorepo); review against the
 * ENACOM table when it changes.
 */
const THREE_DIGIT_AREA_CODES: ReadonlySet<string> = new Set([
    '220',
    '221',
    '223',
    '230',
    '236',
    '237',
    '249',
    '260',
    '261',
    '263',
    '264',
    '266',
    '280',
    '291',
    '294',
    '297',
    '298',
    '299',
    '336',
    '341',
    '342',
    '343',
    '345',
    '351',
    '353',
    '358',
    '362',
    '364',
    '370',
    '376',
    '379',
    '380',
    '381',
    '383',
    '385',
    '387',
    '388'
]);

const ARGENTINE_E164 = /^\+54(9?)(11\d{8}|[23]\d{9})$/;

/**
 * Formats an Argentine phone (RO-RO input, scalar string output by design) for display, e.g. `+543442000000` becomes
 * `+54 3442 00-0000`. Only the text changes; build `tel:` links from the
 * original value.
 *
 * @param params - `phone`: the stored number, any separators allowed.
 * @returns The readable form, or `phone` unchanged when it is not a `+54` number
 *   of 10 national digits (optionally with the mobile `9`).
 */
export function formatArgentinePhone({ phone }: { readonly phone: string }): string {
    const match = ARGENTINE_E164.exec(phone.replace(/[\s().-]/g, ''));
    if (!match) return phone;
    const mobile = match[1] === '9' ? '9 ' : '';
    const national = match[2] as string;
    // Longest match: 2 digits (`11`), then 3, else 4 (prefix-free plan).
    const areaLength = national.startsWith('11')
        ? 2
        : THREE_DIGIT_AREA_CODES.has(national.slice(0, 3))
          ? 3
          : 4;
    const area = national.slice(0, areaLength);
    const subscriber = national.slice(areaLength);
    const split = subscriber.length - 4;
    return `+54 ${mobile}${area} ${subscriber.slice(0, split)}-${subscriber.slice(split)}`;
}
