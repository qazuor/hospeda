/**
 * Secret token of a listing preview link (HOS-354).
 *
 * 32 random bytes, base64url (43 characters). Only the SHA-256 digest is ever
 * stored; a high-entropy random token needs no salt.
 *
 * @module services/listing-preview/listing-preview-token
 */

import { createHash, randomBytes } from 'node:crypto';

/** SHA-256 hex digest of a raw preview token. */
export function hashListingPreviewToken(input: { readonly token: string }): {
    readonly digest: string;
} {
    return { digest: createHash('sha256').update(input.token).digest('hex') };
}

/** Mints a fresh token (return it once, never store it) and its digest. */
export function generateListingPreviewToken(): { readonly token: string; readonly digest: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, digest: hashListingPreviewToken({ token }).digest };
}
