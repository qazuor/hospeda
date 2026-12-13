/**
 * Outbound integrations vault (HOS-2780 spec 7.7), pinned to
 * `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY`: its own blast radius, separate from the
 * AI and social vaults.
 *
 * - The client signing secret is encrypted with the shared AES-256-GCM helper
 *   (`secret-vault-crypto.ts`), whose AES key is `sha256(masterKey)`.
 * - The client API key is stored as `HMAC-SHA256(pepper, key)` hex. The pepper is
 *   `HMAC-SHA256(masterKey, label)`: derived from the same master key but never
 *   equal to the AES key, so neither value reveals the other.
 *
 * Every function throws when the master key is not configured (fail closed).
 * Nothing here logs.
 *
 * @module utils/integration-vault
 */

import { createHmac } from 'node:crypto';
import type { IntegrationEncryptedSecret } from '@repo/db';
import type { IntegrationClientVault } from '@repo/service-core';
import { env } from './env.js';
import {
    decryptSecret as decryptSecretShared,
    encryptSecret as encryptSecretShared
} from './secret-vault-crypto.js';

const MASTER_KEY_NAME = 'HOSPEDA_INTEGRATION_VAULT_MASTER_KEY';

/** Label of the pepper derivation. Changing it invalidates every stored key hash. */
const PEPPER_LABEL = 'hospeda.integration-client.api-key-pepper.v1';

/** Input of {@link createIntegrationVault}. */
export interface CreateIntegrationVaultInput {
    /** Reads the master key; defaults to the env var. Tests inject it. */
    readonly getMasterKey?: () => string | undefined;
}

function requireMasterKey(getMasterKey: () => string | undefined): string {
    const masterKey = getMasterKey();
    if (!masterKey || masterKey.trim() === '') {
        throw new Error(`${MASTER_KEY_NAME} is not set`);
    }
    return masterKey;
}

/**
 * Builds the integrations vault the client service, the feed auth and the relay
 * use.
 *
 * @param input - Optional master-key reader.
 * @returns The vault.
 */
export function createIntegrationVault(
    input: CreateIntegrationVaultInput = {}
): IntegrationClientVault {
    const getMasterKey = input.getMasterKey ?? (() => env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY);
    return {
        hashApiKey: ({ apiKey }) => {
            const pepper = createHmac('sha256', requireMasterKey(getMasterKey))
                .update(PEPPER_LABEL)
                .digest();
            return createHmac('sha256', pepper).update(apiKey).digest('hex');
        },
        encryptSecret: ({ plaintext }): IntegrationEncryptedSecret =>
            encryptSecretShared({
                plaintext,
                masterKey: requireMasterKey(getMasterKey),
                masterKeyName: MASTER_KEY_NAME
            }),
        decryptSecret: (encrypted) =>
            decryptSecretShared({
                ciphertext: encrypted.ciphertext,
                iv: encrypted.iv,
                authTag: encrypted.authTag,
                masterKey: requireMasterKey(getMasterKey),
                masterKeyName: MASTER_KEY_NAME
            }).plaintext
    };
}

/** The process-wide integrations vault, over the env var. */
export const integrationVault: IntegrationClientVault = createIntegrationVault();
