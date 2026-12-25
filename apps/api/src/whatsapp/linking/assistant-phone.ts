/**
 * Hospeda's WhatsApp assistant number, as text for people (HOS-3236).
 *
 * The panel shows the number next to the link code and once the user is
 * linked, so they can find the chat again without the `wa.me` link. The number
 * comes from `HOSPEDA_WHATSAPP_DISPLAY_PHONE`, the same value the `wa.me` link
 * is built from (see `wa-me-url.ts`).
 *
 * @module whatsapp/linking/assistant-phone
 */
import { formatArgentinePhone } from '@repo/utils/phone';

/**
 * Formats the assistant's public number for display.
 *
 * Argentine numbers get the readable international form (e.g.
 * `+54 9 343 543-1234`); a number the phone metadata does not recognise is
 * returned trimmed, as configured. An unset or blank value, or one with no
 * digits, gives `null`: there is no number to show, and the panel renders
 * nothing for it.
 *
 * @param input - `displayPhone`: the configured number in E.164, or `undefined`.
 * @returns `phone`: the number to show, or `null` when none is configured.
 *
 * @example
 * ```ts
 * resolveAssistantPhone({ displayPhone: '+5493435431234' });
 * // { phone: '+54 9 343 543-1234' }
 * resolveAssistantPhone({ displayPhone: undefined });
 * // { phone: null }
 * ```
 */
export function resolveAssistantPhone(input: { readonly displayPhone: string | undefined }): {
    readonly phone: string | null;
} {
    const configured = (input.displayPhone ?? '').trim();
    if (configured.replace(/\D/g, '') === '') return { phone: null };
    return { phone: formatArgentinePhone({ phone: configured }) };
}
