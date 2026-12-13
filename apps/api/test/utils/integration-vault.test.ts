/**
 * HOS-2780 PR 4: the integrations vault. The key hash is an HMAC under a pepper
 * derived from the master key; the secret round-trips through AES-256-GCM; both fail
 * closed without the master key.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createIntegrationVault } from '../../src/utils/integration-vault';

const MASTER = 'integration-vault-unit-test-master-key-0123456789';

describe('createIntegrationVault', () => {
    it('hashes a key deterministically, per master key, never as a bare SHA/HMAC of the master', () => {
        // Arrange
        const vault = createIntegrationVault({ getMasterKey: () => MASTER });
        const other = createIntegrationVault({ getMasterKey: () => `${MASTER}-other` });

        // Act
        const hash = vault.hashApiKey({ apiKey: 'the-key' });

        // Assert
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(vault.hashApiKey({ apiKey: 'the-key' })).toBe(hash);
        expect(vault.hashApiKey({ apiKey: 'other-key' })).not.toBe(hash);
        expect(other.hashApiKey({ apiKey: 'the-key' })).not.toBe(hash);
        // The pepper is derived, not the master key used directly.
        expect(hash).not.toBe(createHmac('sha256', MASTER).update('the-key').digest('hex'));
    });

    it('round-trips a signing secret and stores no plaintext', () => {
        // Arrange
        const vault = createIntegrationVault({ getMasterKey: () => MASTER });

        // Act
        const encrypted = vault.encryptSecret({ plaintext: 'sign-me' });

        // Assert
        expect(JSON.stringify(encrypted)).not.toContain('sign-me');
        expect(vault.decryptSecret(encrypted)).toBe('sign-me');
        const wrong = createIntegrationVault({ getMasterKey: () => `${MASTER}-other` });
        expect(() => wrong.decryptSecret(encrypted)).toThrow();
    });

    it('fails closed without a master key', () => {
        // Arrange
        const vault = createIntegrationVault({ getMasterKey: () => undefined });

        // Act + Assert
        expect(() => vault.hashApiKey({ apiKey: 'k' })).toThrow(
            /HOSPEDA_INTEGRATION_VAULT_MASTER_KEY/
        );
        expect(() => vault.encryptSecret({ plaintext: 's' })).toThrow();
    });
});
