/**
 * @file env-whatsapp-display-phone.test.ts
 * @description HOS-2185 T-046: validation of HOSPEDA_WHATSAPP_PILOT_USER_IDS (CSV of UUIDs, optional, blank = unset).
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

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const parse = (value: string | undefined) => {
    const result = ApiEnvSchema.safeParse(baseEnv({ HOSPEDA_WHATSAPP_PILOT_USER_IDS: value }));
    return result;
};

describe('HOSPEDA_WHATSAPP_PILOT_USER_IDS', () => {
    it.each([
        ['unset', undefined],
        ['empty', ''],
        ['blank', '   '],
        ['only commas', ' , ,']
    ])('means no allowlist when %s', (_label, value) => {
        // Act
        const result = parse(value);

        // Assert
        expect(result.success).toBe(true);
        if (!result.success) return;
        const ids = result.data.HOSPEDA_WHATSAPP_PILOT_USER_IDS;
        expect(ids === undefined || ids.length === 0).toBe(true);
    });

    it('parses a comma-separated list, trimming and lower-casing', () => {
        // Act
        const result = parse(` ${A.toUpperCase()} , ${B},`);

        // Assert
        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.HOSPEDA_WHATSAPP_PILOT_USER_IDS).toEqual([A, B]);
    });

    it.each(['not-a-uuid', `${A},oops`, '12345'])('rejects %j at boot', (value) => {
        // Act
        const result = parse(value);

        // Assert
        expect(result.success).toBe(false);
    });
});
