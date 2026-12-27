/**
 * OAuth credential vault crypto util (HOS-45 T-004).
 *
 * Symmetric AES-256-GCM encryption/decryption for OAuth provider credentials
 * (access tokens, refresh tokens, client secrets) at rest. The master key
 * comes ONLY from `env.HOSPEDA_OAUTH_VAULT_MASTER_KEY` (read here and nowhere
 * else). This is a deliberate near-duplicate of `ai-vault.ts`, NOT a shared
 * extraction: the OAuth vault's key material and code path are kept fully
 * independent from the AI credential vault so the two blast radii never mix,
 * even though the two providers may one day both need rotation at the same
 * time.
 *
 * Output shape mirrors the OAuth credentials storage columns
 * (`ciphertext`, `iv`, `auth_tag`), all stored as base64 strings.
 *
 * The key derivation, IV length, and auth tag length mirror `ai-vault.ts`
 * exactly (`sha256(masterKey)`, 12-byte IV, 16-byte auth tag) for consistency
 * across the two vaults. Changing this derivation later would make all
 * previously-encrypted credentials undecryptable.
 *
 * @module utils/oauth-vault
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { env } from './env.js';

/** AES-256-GCM. */
const ALGORITHM = 'aes-256-gcm' as const;

/** GCM initialisation vector length: 12 bytes / 96 bits (the GCM-recommended nonce size). */
const IV_BYTES = 12;

/**
 * The encrypted form of a secret, ready to persist into the OAuth
 * credentials storage columns. All fields are base64-encoded.
 */
export interface EncryptedSecret {
    /** AES-256-GCM ciphertext (base64). */
    readonly ciphertext: string;
    /** AES-256-GCM initialisation vector, 12 bytes (base64). Unique per encryption. */
    readonly iv: string;
    /** AES-256-GCM authentication tag, 16 bytes (base64). Verifies integrity on decrypt. */
    readonly authTag: string;
}

/**
 * Derives the 32-byte AES-256 key from the configured master key.
 *
 * @returns The 32-byte key buffer.
 * @throws {Error} When `HOSPEDA_OAUTH_VAULT_MASTER_KEY` is not configured.
 */
function deriveKey(): Buffer {
    const masterKey = env.HOSPEDA_OAUTH_VAULT_MASTER_KEY;
    if (masterKey === undefined || masterKey.length === 0) {
        throw new Error(
            'HOSPEDA_OAUTH_VAULT_MASTER_KEY is not set. The OAuth credential vault cannot ' +
                'encrypt or decrypt without it. Generate one with: openssl rand -base64 32'
        );
    }
    // sha256 always yields exactly 32 bytes — the AES-256 key length.
    return createHash('sha256').update(masterKey, 'utf8').digest();
}

/**
 * Keyed digest of a value (HMAC-SHA256), to compare secrets without storing them (HOS-4085).
 *
 * Each context gets its own subkey, so the digests of two uses never match each other and
 * the encryption key itself is never used to authenticate.
 *
 * @param input.context - Names the use and its version, e.g. `hospeda:calendar-feed:v1`.
 * @param input.value - The value to digest. MUST NOT be logged when it is a secret.
 * @returns 64 hexadecimal characters.
 * @throws {Error} When the master key is not configured.
 */
export function hmacWithVaultKey(input: {
    readonly context: string;
    readonly value: string;
}): string {
    const subkey = createHmac('sha256', deriveKey()).update(input.context, 'utf8').digest();
    return createHmac('sha256', subkey).update(input.value, 'utf8').digest('hex');
}

/**
 * Encrypts a plaintext secret with AES-256-GCM using a fresh random IV.
 *
 * @param input - The plaintext to encrypt.
 * @returns The base64-encoded {@link EncryptedSecret} (ciphertext + iv + authTag).
 * @throws {Error} When the master key is not configured.
 *
 * @example
 * ```ts
 * const enc = encryptSecret({ plaintext: 'APP_USR-refresh-token-value' });
 * // → { ciphertext: '...', iv: '...', authTag: '...' } (all base64)
 * ```
 */
export function encryptSecret(input: { readonly plaintext: string }): EncryptedSecret {
    const { plaintext } = input;
    const key = deriveKey();
    const iv = randomBytes(IV_BYTES);

    // authTagLength is explicit so a future algorithm/default change can never
    // silently weaken the tag (semgrep gcm-no-tag-length).
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: 16 });
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
        ciphertext: ciphertext.toString('base64'),
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64')
    };
}

/**
 * Decrypts an {@link EncryptedSecret} produced by {@link encryptSecret}.
 *
 * The GCM auth tag is verified on `final()`: any tampering with the ciphertext,
 * iv, or auth tag throws instead of returning corrupted plaintext.
 *
 * @param input - The base64-encoded ciphertext + iv + authTag.
 * @returns The decrypted plaintext.
 * @throws {Error} When the master key is not configured, or when authentication
 *   fails (tampered ciphertext/iv/authTag, or wrong key).
 *
 * @example
 * ```ts
 * const { plaintext } = decryptSecret(enc);
 * ```
 */
export function decryptSecret(input: EncryptedSecret): { readonly plaintext: string } {
    const { ciphertext, iv, authTag } = input;
    const key = deriveKey();

    // Explicit authTagLength rejects truncated auth tags outright instead of
    // accepting any tag length the attacker supplies (semgrep gcm-no-tag-length).
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64'), {
        authTagLength: 16
    });
    decipher.setAuthTag(Buffer.from(authTag, 'base64'));

    const plaintext = Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64')),
        decipher.final()
    ]);

    return { plaintext: plaintext.toString('utf8') };
}
