/**
 * Meta webhook signature verification (HOS-2185 spec §6.3 step 1, G-4, AC-2).
 *
 * Meta signs every WhatsApp webhook POST with `X-Hub-Signature-256:
 * sha256=<hex>`, an HMAC-SHA256 of the RAW request body keyed with the app
 * secret. The body must be verified exactly as received: parsing and
 * re-serializing it changes the bytes and breaks the signature.
 *
 * @module whatsapp/channel/whatsapp-signature
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** Header prefix Meta uses for the SHA-256 signature. */
const SIGNATURE_PREFIX = 'sha256=';

/** A SHA-256 digest in hex: exactly 64 hex characters. */
const SHA256_HEX = /^[0-9a-fA-F]{64}$/;

/** Why a signature was rejected. Never includes secret material. */
export type WhatsAppSignatureFailure = 'missing_header' | 'malformed_header' | 'mismatch';

/** Result of {@link verifyWhatsAppSignature}. */
export type WhatsAppSignatureResult =
    | { readonly valid: true }
    | { readonly valid: false; readonly reason: WhatsAppSignatureFailure };

/** Input object for {@link verifyWhatsAppSignature}. */
export interface VerifyWhatsAppSignatureInput {
    /** The request body exactly as received, before any JSON parsing. */
    readonly rawBody: string;
    /** The `X-Hub-Signature-256` header value, if present. */
    readonly header: string | undefined;
    /** The Meta app secret (`HOSPEDA_WHATSAPP_APP_SECRET`). */
    readonly appSecret: string;
}

/**
 * Verifies Meta's `X-Hub-Signature-256` header against the raw body.
 *
 * The header format and length are checked before the constant-time compare,
 * so a wrong-length value is rejected without `timingSafeEqual` throwing. The
 * secret is never logged or returned.
 *
 * @param input - Raw body, header value and app secret.
 * @returns `{ valid: true }` or `{ valid: false, reason }`.
 *
 * @example
 * ```ts
 * const result = verifyWhatsAppSignature({
 *   rawBody: await c.req.text(),
 *   header: c.req.header('x-hub-signature-256'),
 *   appSecret: env.HOSPEDA_WHATSAPP_APP_SECRET,
 * });
 * if (!result.valid) return c.body(null, 401);
 * ```
 */
export function verifyWhatsAppSignature(
    input: VerifyWhatsAppSignatureInput
): WhatsAppSignatureResult {
    const { rawBody, header, appSecret } = input;
    if (header === undefined || header === '') {
        return { valid: false, reason: 'missing_header' };
    }
    if (!header.startsWith(SIGNATURE_PREFIX)) {
        return { valid: false, reason: 'malformed_header' };
    }
    const receivedHex = header.slice(SIGNATURE_PREFIX.length);
    if (!SHA256_HEX.test(receivedHex)) {
        return { valid: false, reason: 'malformed_header' };
    }

    const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
    const received = Buffer.from(receivedHex, 'hex');
    return timingSafeEqual(expected, received)
        ? { valid: true }
        : { valid: false, reason: 'mismatch' };
}
