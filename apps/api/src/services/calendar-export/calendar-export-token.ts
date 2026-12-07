/**
 * Secret token of the owner iCal export feed (HOS-2588).
 *
 * 32 random bytes, base64url (43 characters). Only the SHA-256 digest is ever
 * stored; a high-entropy random token needs no salt.
 *
 * @module services/calendar-export/calendar-export-token
 */

import { createHash, randomBytes } from 'node:crypto';

/**
 * SHA-256 hex digest of a raw token.
 *
 * @param input.token - The raw token as it appears in the feed URL.
 */
export function hashCalendarExportToken(input: { readonly token: string }): {
    readonly digest: string;
} {
    return { digest: createHash('sha256').update(input.token).digest('hex') };
}

/**
 * Mints a fresh token and its digest.
 *
 * @returns The raw token (show it once, never store it) and its digest.
 */
export function generateCalendarExportToken(): {
    readonly token: string;
    readonly digest: string;
} {
    const token = randomBytes(32).toString('base64url');
    return { token, digest: hashCalendarExportToken({ token }).digest };
}
