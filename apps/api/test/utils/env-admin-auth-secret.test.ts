/**
 * @file env-admin-auth-secret.test.ts
 * @description HOS-2766 T-019 (AC-8): the admin Better Auth secret is required,
 * at least 32 characters, and must differ from the web secret. Each failure
 * names the variable so the operator knows what to fix.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ config: vi.fn() }));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { ApiEnvSchema } from '../../src/utils/env';

const WEB_SECRET = 'test_better_auth_secret_key_32chars!';
const ADMIN_SECRET = 'test_better_auth_ADMIN_secret_32chars!';

const baseEnv = (overrides: Record<string, string | undefined> = {}) => ({
    NODE_ENV: 'test',
    HOSPEDA_API_URL: 'http://localhost:3001',
    HOSPEDA_DATABASE_URL: 'postgresql://localhost:5432/hospeda_test',
    HOSPEDA_BETTER_AUTH_SECRET: WEB_SECRET,
    HOSPEDA_BETTER_AUTH_ADMIN_SECRET: ADMIN_SECRET,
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

/** Collects the issues that point at the admin secret. */
const adminSecretIssues = (overrides: Record<string, string | undefined>) => {
    const result = ApiEnvSchema.safeParse(baseEnv(overrides));
    if (result.success) {
        return { success: true, issues: [] as { message: string }[] };
    }
    return {
        success: false,
        issues: result.error.issues.filter(
            (issue) => issue.path[0] === 'HOSPEDA_BETTER_AUTH_ADMIN_SECRET'
        )
    };
};

describe('HOSPEDA_BETTER_AUTH_ADMIN_SECRET (HOS-2766 AC-8)', () => {
    it('accepts a distinct secret of at least 32 characters', () => {
        // Act
        const result = ApiEnvSchema.safeParse(baseEnv());

        // Assert
        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.HOSPEDA_BETTER_AUTH_ADMIN_SECRET).toBe(ADMIN_SECRET);
    });

    it('fails when absent', () => {
        // Act
        const { success, issues } = adminSecretIssues({
            HOSPEDA_BETTER_AUTH_ADMIN_SECRET: undefined
        });

        // Assert
        expect(success).toBe(false);
        expect(issues).toHaveLength(1);
    });

    it('fails when shorter than 32 characters, naming the variable', () => {
        // Act
        const { success, issues } = adminSecretIssues({
            HOSPEDA_BETTER_AUTH_ADMIN_SECRET: 'too-short-admin-secret'
        });

        // Assert
        expect(success).toBe(false);
        expect(issues[0]?.message).toContain('HOSPEDA_BETTER_AUTH_ADMIN_SECRET');
        expect(issues[0]?.message).toContain('32');
    });

    it('fails when equal to the web secret, naming both variables and how to fix it', () => {
        // Act
        const { success, issues } = adminSecretIssues({
            HOSPEDA_BETTER_AUTH_ADMIN_SECRET: WEB_SECRET
        });

        // Assert
        expect(success).toBe(false);
        expect(issues).toHaveLength(1);
        expect(issues[0]?.message).toContain('HOSPEDA_BETTER_AUTH_ADMIN_SECRET');
        expect(issues[0]?.message).toContain('HOSPEDA_BETTER_AUTH_SECRET');
        expect(issues[0]?.message).toContain('openssl rand -base64 32');
    });
});
