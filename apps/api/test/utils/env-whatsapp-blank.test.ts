/**
 * @file env-whatsapp-blank.test.ts
 * @description HOS-2185 M2: a blank WhatsApp variable (Coolify leaves the key with an
 * empty value) is read as unset and must never break API boot, flag on or off.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ config: vi.fn() }));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { ApiEnvSchema } from '../../src/utils/env';

const baseEnv = (overrides: Record<string, string | undefined> = {}) => ({
    NODE_ENV: 'test',
    HOSPEDA_API_URL: 'http://localhost:3001',
    HOSPEDA_DATABASE_URL: 'postgresql://localhost:5432/hospeda_test',
    HOSPEDA_BETTER_AUTH_SECRET: 'test_better_auth_secret_key_32chars!',
    HOSPEDA_BETTER_AUTH_ADMIN_SECRET: 'test_better_auth_ADMIN_secret_32chars!',
    HOSPEDA_BETTER_AUTH_URL: 'http://localhost:3001/api/auth',
    HOSPEDA_SITE_URL: 'http://localhost:4321',
    HOSPEDA_LOCATION_SALT: 'test-location-salt-fixed-for-deterministic-tests-32+chars',
    HOSPEDA_VIEWS_HASH_SECRET: 'test-views-hash-secret-fixed-for-deterministic-tests-32ch',
    HOSPEDA_AI_VAULT_MASTER_KEY: 'test-vault-master-key-0123456789abcd',
    HOSPEDA_ADMIN_URL: 'http://localhost:3000',
    HOSPEDA_REVALIDATION_SECRET: 'test-revalidation-secret-at-least-32-characters-x',
    HOSPEDA_NEWSLETTER_HMAC_SECRET: 'test-newsletter-hmac-secret-at-least-32-characters',
    ...overrides
});

describe('WhatsApp env vars: blank is unset', () => {
    it.each([
        'HOSPEDA_WHATSAPP_ACCESS_TOKEN',
        'HOSPEDA_WHATSAPP_PHONE_NUMBER_ID',
        'HOSPEDA_WHATSAPP_APP_SECRET',
        'HOSPEDA_WHATSAPP_VERIFY_TOKEN',
        'HOSPEDA_WHATSAPP_DISPLAY_PHONE'
    ] as const)('reads a blank or whitespace %s as undefined', (key) => {
        for (const value of ['', '   ']) {
            // Act
            const result = ApiEnvSchema.safeParse(baseEnv({ [key]: value }));

            // Assert
            expect(result.success).toBe(true);
            if (!result.success) return;
            expect(result.data[key]).toBeUndefined();
        }
    });

    it('falls back to the default version when HOSPEDA_WHATSAPP_GRAPH_API_VERSION is blank', () => {
        for (const value of ['', '  ']) {
            // Act
            const result = ApiEnvSchema.safeParse(
                baseEnv({ HOSPEDA_WHATSAPP_GRAPH_API_VERSION: value })
            );

            // Assert
            expect(result.success).toBe(true);
            if (!result.success) return;
            expect(result.data.HOSPEDA_WHATSAPP_GRAPH_API_VERSION).toBe('v27.0');
        }
    });

    it('still validates a non-blank value', () => {
        // Act
        const version = ApiEnvSchema.safeParse(
            baseEnv({ HOSPEDA_WHATSAPP_GRAPH_API_VERSION: 'latest' })
        );
        const phone = ApiEnvSchema.safeParse(baseEnv({ HOSPEDA_WHATSAPP_DISPLAY_PHONE: 'abc' }));
        const ok = ApiEnvSchema.safeParse(
            baseEnv({
                HOSPEDA_WHATSAPP_GRAPH_API_VERSION: 'v28.1',
                HOSPEDA_WHATSAPP_APP_SECRET: ' secret '
            })
        );

        // Assert
        expect(version.success).toBe(false);
        expect(phone.success).toBe(false);
        expect(ok.success).toBe(true);
        if (!ok.success) return;
        expect(ok.data.HOSPEDA_WHATSAPP_GRAPH_API_VERSION).toBe('v28.1');
        expect(ok.data.HOSPEDA_WHATSAPP_APP_SECRET).toBe('secret');
    });
});
