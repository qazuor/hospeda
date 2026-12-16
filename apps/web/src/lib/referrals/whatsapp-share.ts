/**
 * The «Compartir por WhatsApp» link of the referrals page (HOS-3102).
 *
 * @module lib/referrals/whatsapp-share
 */

/** Origin and path of WhatsApp's click-to-share endpoint (no phone number: the person picks the chat). */
const WHATSAPP_SHARE_URL = 'https://wa.me/';

/**
 * Builds the `wa.me` share URL: `https://wa.me/?text=<encoded "message link">`.
 *
 * The message and the link travel as ONE `text` value joined by a single space and
 * encoded with `encodeURIComponent`, so `&`, `#`, `?` and spaces in either part can
 * never end the parameter early or open a second one.
 *
 * @param input.message - The localized, already-written invitation text
 * @param input.link - The person's personal referral link
 * @returns The absolute URL to open in a new tab
 */
export function buildWhatsAppShareUrl({
    message,
    link
}: {
    readonly message: string;
    readonly link: string;
}): string {
    return `${WHATSAPP_SHARE_URL}?text=${encodeURIComponent(`${message} ${link}`)}`;
}
