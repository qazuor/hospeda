/**
 * wa.me deep link for the WhatsApp assistant (HOS-2185 T-030, spec 6.4).
 *
 * The single place that turns a link code into the URL that opens the chat
 * with the assistant, code prefilled. The number comes from
 * `HOSPEDA_WHATSAPP_DISPLAY_PHONE` (the phone number id the Cloud API uses is
 * not the dialable number, so it cannot be derived).
 *
 * @module whatsapp/linking/wa-me-url
 */

/**
 * Builds `https://wa.me/<digits>?text=<code>`.
 *
 * When the display phone is unset (or holds no digits) there is no safe link
 * to build, so the result is `null` and the caller still answers the code: the
 * panel then shows it and asks the user to send it to the assistant by hand.
 * Nothing throws: a missing optional variable must not break linking.
 *
 * @param input - `code`: the plain link code. `displayPhone`: the assistant's
 *   public number in E.164 (any formatting is tolerated, only digits are kept).
 * @returns `url`: the wa.me link, or `null` when the number is not configured.
 *
 * @example
 * ```ts
 * resolveWaMeUrl({ code: 'HOS-K7PM-3QXD', displayPhone: '+5493442000000' });
 * // { url: 'https://wa.me/5493442000000?text=HOS-K7PM-3QXD' }
 * ```
 */
export function resolveWaMeUrl(input: {
    readonly code: string;
    readonly displayPhone: string | undefined;
}): { readonly url: string | null } {
    const digits = (input.displayPhone ?? '').replace(/\D/g, '');
    if (digits === '') return { url: null };
    return { url: `https://wa.me/${digits}?text=${encodeURIComponent(input.code)}` };
}
