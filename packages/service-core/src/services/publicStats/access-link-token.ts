/**
 * @file access-link-token.ts
 * @description Token of a public stats personal access link (HOS-3217 F2, §6.12).
 *
 * The raw token is 32 bytes of CSPRNG output in base64url (43 characters) behind
 * the `hst_` prefix. It is returned to the admin exactly once, at creation; the
 * database keeps only its SHA-256 hex and the last four characters. A random
 * 256-bit token needs no salt and no slow hash. Generic on purpose: it does not
 * reuse the partner-claim helper, which belongs to another domain.
 */

import { createHash, randomBytes } from 'node:crypto';
import { PUBLIC_STATS_ACCESS_TOKEN_PREFIX } from '@repo/schemas';

/** Random bytes behind one token. */
export const PUBLIC_STATS_ACCESS_TOKEN_BYTES = 32;

/**
 * SHA-256 hex digest of a raw token.
 *
 * @param input.token - The raw token as it appears in the link
 */
export function hashPublicStatsAccessToken({ token }: { readonly token: string }): {
    readonly hash: string;
} {
    return { hash: createHash('sha256').update(token).digest('hex') };
}

/**
 * Mints a token.
 *
 * @returns The raw token (show it once, store nothing of it), its hash and its hint
 */
export function generatePublicStatsAccessToken(): {
    readonly token: string;
    readonly hash: string;
    readonly hint: string;
} {
    const token = `${PUBLIC_STATS_ACCESS_TOKEN_PREFIX}${randomBytes(PUBLIC_STATS_ACCESS_TOKEN_BYTES).toString('base64url')}`;
    return { token, hash: hashPublicStatsAccessToken({ token }).hash, hint: token.slice(-4) };
}
