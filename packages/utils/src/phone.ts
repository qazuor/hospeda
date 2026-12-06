/**
 * Phone display helpers.
 *
 * @module utils/phone
 */

/**
 * Argentine area codes of 3 digits. Every other area code that is not `11`
 * (2 digits) has 4 digits. A national number is always 10 digits, so the
 * subscriber part is whatever is left after the area code.
 */
const THREE_DIGIT_AREA_CODES: ReadonlySet<string> = new Set([
    '220',
    '221',
    '223',
    '224',
    '225',
    '226',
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
    '296',
    '297',
    '298',
    '299',
    '336',
    '341',
    '342',
    '343',
    '345',
    '348',
    '351',
    '353',
    '358',
    '362',
    '364',
    '370',
    '371',
    '376',
    '379',
    '380',
    '381',
    '383',
    '385',
    '387',
    '388'
]);

const ARGENTINE_E164 = /^\+54(9?)(\d{10})$/;

/**
 * Formats an Argentine phone for display, e.g. `+543442000000` becomes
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
