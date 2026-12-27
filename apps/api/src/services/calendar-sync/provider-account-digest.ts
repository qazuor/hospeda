/**
 * Digest of a Google account (HOS-4082).
 *
 * Revoking a Google grant closes every connection that shares the account, so the platform
 * must know when a connection is the account's last one. The account is identified by the id
 * of its main (primary) calendar, which the sync already reads with the permissions it holds.
 * The digest is an HMAC keyed by the credential vault, so a copy of the table alone cannot be
 * tested against calendar ids.
 *
 * **SECURITY**: the digest is never used to look for duplicates, only to decide whether this
 * is the account's last connection at revocation time.
 *
 * @module services/calendar-sync/provider-account-digest
 */

import { hmacWithVaultKey } from '../../utils/oauth-vault.js';

/** Separates these digests from any other use of the vault key. */
const ACCOUNT_DIGEST_CONTEXT = 'hospeda:calendar-account:v1';

/**
 * Digest of the Google account behind a connection.
 *
 * @param input.primaryCalendarId - The real id of the account's main calendar, never the
 *   `primary` alias. MUST NOT be logged.
 * @returns 64 hexadecimal characters.
 */
export function buildProviderAccountDigest({
    primaryCalendarId
}: {
    readonly primaryCalendarId: string;
}): string {
    return hmacWithVaultKey({ context: ACCOUNT_DIGEST_CONTEXT, value: primaryCalendarId });
}
