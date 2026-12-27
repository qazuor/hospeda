/**
 * Integration tests for brute-force login lockout flow.
 * Validates the end-to-end lockout behavior against the real app.
 *
 * SPEC-026 T-008: Brute-force login lockout integration test.
 *
 * Uses a reduced MAX_ATTEMPTS (3) for faster test execution.
 * Runs under vitest.config.e2e.ts with real database via testDb.
 *
 * @module login-lockout.test
 */

// Set lockout threshold BEFORE any imports so the lazy config picks it up
process.env.HOSPEDA_AUTH_LOCKOUT_MAX_ATTEMPTS = '3';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import {
    clearLockoutStore,
    SIGN_IN_ACCOUNT_LOCKOUT_FACTOR
} from '../../../src/middlewares/auth-lockout';
import type { AppOpenAPI } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { forceVerifyEmail } from '../../e2e/helpers/auth-helpers';
import { testDb } from '../../e2e/setup/test-database';

/** Maximum failed attempts before lockout (matches process.env override) */
const MAX_ATTEMPTS = 3;

/** Sign-in endpoint path */
const SIGN_IN_PATH = '/api/auth/sign-in/email';

/** The admin panel's own sign-in endpoint (separate Better Auth instance). */
const ADMIN_SIGN_IN_PATH = '/api/admin-auth/sign-in/email';

/** Origin of the admin panel, the only one its instance trusts. */
const ADMIN_ORIGIN = 'http://localhost:3000';

/** Sign-up endpoint path */
const SIGN_UP_PATH = '/api/auth/sign-up/email';

/** Shared request headers for all test requests */
const BASE_HEADERS: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'vitest',
    // Better Auth's CSRF protection (advanced.disableCSRFCheck: false) rejects
    // mutating requests without a trusted Origin header (MISSING_OR_NULL_ORIGIN).
    // Without it, sign-in returns 403 before the lockout middleware can count
    // the failed attempt, so the 401→429 threshold is never reached.
    // Matches HOSPEDA_SITE_URL.
    origin: 'http://localhost:4321'
};

/** Test user credentials */
const TEST_EMAIL = `lockout-test-${Date.now()}@example.com`;
const TEST_PASSWORD = 'TestPassword123!';
const WRONG_PASSWORD = 'WrongPassword999!';

/**
 * Helper to send a sign-in request to the app.
 *
 * @param params - The request parameters
 * @param params.app - Hono app instance
 * @param params.email - Email to sign in with
 * @param params.password - Password to sign in with
 * @param params.ip - Client address the request comes from
 * @param params.surface - App the sign-in is for
 * @returns The fetch Response
 */
async function signIn({
    app,
    email,
    password,
    ip = '203.0.113.1',
    surface = 'web'
}: {
    app: AppOpenAPI;
    email: string;
    password: string;
    ip?: string;
    surface?: 'web' | 'admin';
}): Promise<Response> {
    const admin = surface === 'admin';
    return app.request(admin ? ADMIN_SIGN_IN_PATH : SIGN_IN_PATH, {
        method: 'POST',
        headers: {
            ...BASE_HEADERS,
            'x-forwarded-for': ip,
            ...(admin ? { origin: ADMIN_ORIGIN } : {})
        },
        body: JSON.stringify({ email, password })
    });
}

/**
 * Helper to send a sign-up request to the app.
 *
 * @param params - The request parameters
 * @param params.app - Hono app instance
 * @param params.email - Email to register
 * @param params.password - Password for new account
 * @param params.name - Display name for the user
 * @returns The fetch Response
 */
async function signUp({
    app,
    email,
    password,
    name
}: {
    app: AppOpenAPI;
    email: string;
    password: string;
    name: string;
}): Promise<Response> {
    return app.request(SIGN_UP_PATH, {
        method: 'POST',
        headers: BASE_HEADERS,
        body: JSON.stringify({ email, password, name })
    });
}

describe('Auth Login Lockout Integration', () => {
    let app: AppOpenAPI;

    beforeAll(async () => {
        validateApiEnv();
        app = initApp();
        await testDb.setup();

        // Create a test user via Better Auth signup
        const signUpRes = await signUp({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD,
            name: 'Lockout Test User'
        });

        // Accept 200 (created) or 409 (already exists from a previous run)
        if (signUpRes.status !== 200 && signUpRes.status !== 409) {
            const body = await signUpRes.text();
            throw new Error(`Failed to create test user (status ${signUpRes.status}): ${body}`);
        }

        // The "reset lockout counter after successful login" test needs a
        // successful sign-in, which Better Auth blocks until the email is
        // verified. Remove the fire-and-forget email-verify race.
        await forceVerifyEmail({ email: TEST_EMAIL });
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    afterEach(async () => {
        // Reset lockout state between tests to prevent pollution
        await clearLockoutStore();
    });

    it('should allow login attempts before reaching lockout threshold', async () => {
        // Arrange: attempt fewer than MAX_ATTEMPTS failed logins
        const attemptsBeforeThreshold = MAX_ATTEMPTS - 1;

        // Act & Assert: each attempt should return 401 (invalid credentials), not 429
        for (let i = 0; i < attemptsBeforeThreshold; i++) {
            const res = await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD
            });

            expect(res.status, `Attempt ${i + 1} should be 401, not 429`).not.toBe(429);
            // Better Auth returns 401 or 200-with-error for invalid credentials
            // The key assertion is that it is NOT 429 (not locked out)
        }
    });

    it('should return 429 after exceeding lockout threshold', async () => {
        // Arrange: exhaust all allowed attempts
        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD
            });
        }

        // Act: one more attempt should trigger lockout
        const lockedRes = await signIn({
            app,
            email: TEST_EMAIL,
            password: WRONG_PASSWORD
        });

        // Assert
        expect(lockedRes.status).toBe(429);
        const body = await lockedRes.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('ACCOUNT_LOCKED');
    });

    it('should include Retry-After header in lockout response', async () => {
        // Arrange: trigger lockout
        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD
            });
        }

        // Act: attempt after lockout
        const lockedRes = await signIn({
            app,
            email: TEST_EMAIL,
            password: WRONG_PASSWORD
        });

        // Assert
        expect(lockedRes.status).toBe(429);

        const retryAfter = lockedRes.headers.get('retry-after');
        expect(retryAfter).toBeTruthy();

        const retryAfterSeconds = Number(retryAfter);
        expect(retryAfterSeconds).toBeGreaterThan(0);

        // Also verify the body includes retryAfter
        const body = await lockedRes.json();
        expect(body.error.retryAfter).toBeGreaterThan(0);
    });

    it('should reset lockout counter after successful login', async () => {
        // Arrange: accumulate some failed attempts (but not enough to lock)
        const attemptsBeforeThreshold = MAX_ATTEMPTS - 1;

        for (let i = 0; i < attemptsBeforeThreshold; i++) {
            await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD
            });
        }

        // Act: successful login should reset the counter
        const successRes = await signIn({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD
        });

        // Verify successful login (200 with no error)
        expect(successRes.status).toBe(200);

        // Act: after reset, failed attempts should count from zero again.
        // Make (MAX_ATTEMPTS - 1) more failed attempts.. should NOT trigger lockout.
        for (let i = 0; i < attemptsBeforeThreshold; i++) {
            const res = await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD
            });

            expect(res.status, `Post-reset attempt ${i + 1} should not be 429`).not.toBe(429);
        }
    });

    // ── HOS-4424: failing with somebody's email must not lock that person out ──

    /** Fails `times` sign-ins with the test email. */
    const fail = async ({
        times,
        ip,
        surface
    }: {
        times: number;
        ip: string;
        surface?: 'web' | 'admin';
    }) => {
        const statuses: number[] = [];
        for (let i = 0; i < times; i++) {
            const res = await signIn({
                app,
                email: TEST_EMAIL,
                password: WRONG_PASSWORD,
                ip,
                surface
            });
            statuses.push(res.status);
        }
        return statuses;
    };

    it.each([
        'web',
        'admin'
    ] as const)('AC-F5-10.1: the owner signs in to %s from another connection while a stranger is locked', async (surface) => {
        // Arrange
        const stranger = await fail({ times: MAX_ATTEMPTS + 1, ip: '198.51.100.1', surface });

        // Act
        const owner = await signIn({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD,
            ip: '203.0.113.7',
            surface
        });

        // Assert
        expect(stranger.at(-1)).toBe(429);
        expect(owner.status).toBe(200);
    });

    it('AC-F5-10.1: failures on the web do not count for the admin', async () => {
        // Arrange: same connection on both apps.
        const ip = '203.0.113.7';
        const web = await fail({ times: MAX_ATTEMPTS + 1, ip });

        // Act
        const admin = await signIn({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD,
            ip,
            surface: 'admin'
        });

        // Assert
        expect(web.at(-1)).toBe(429);
        expect(admin.status).toBe(200);
    });

    it('AC-F5-10.2: many connections failing on one account lock it for everyone', async () => {
        // Arrange: ten connections, none of them over its own threshold alone.
        const cap = MAX_ATTEMPTS * SIGN_IN_ACCOUNT_LOCKOUT_FACTOR;
        for (let i = 0; i < cap / MAX_ATTEMPTS; i++) {
            const statuses = await fail({ times: MAX_ATTEMPTS, ip: `198.51.100.${i}` });
            expect(statuses).not.toContain(429);
        }

        // Act
        const res = await signIn({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD,
            ip: '203.0.113.7'
        });

        // Assert: locked for the rest of the 15-minute window.
        expect(res.status).toBe(429);
        const body = await res.json();
        expect(body.error.code).toBe('ACCOUNT_LOCKED');
        expect(body.error.retryAfter).toBeGreaterThan(14 * 60 - 60);
        expect(body.error.retryAfter).toBeLessThanOrEqual(15 * 60);
    }, 120_000);

    it('AC-F5-10.2: failures from an address that changes every time still reach the cap', async () => {
        // Arrange: whatever the address header says, even if it is not an address.
        const malformed = ['not-an-ip', '999.1.1.1', '::::', 'a:b:c', '%3A', '-', '*'];
        const cap = MAX_ATTEMPTS * SIGN_IN_ACCOUNT_LOCKOUT_FACTOR;
        const statuses: number[] = [];

        // Act: one failure per address, so no single one reaches its own limit.
        for (let i = 0; i < cap; i++) {
            const ip = malformed[i] ?? `198.51.100.${i}`;
            statuses.push(...(await fail({ times: 1, ip })));
        }
        const next = await signIn({
            app,
            email: TEST_EMAIL,
            password: TEST_PASSWORD,
            ip: 'yet-another-address'
        });

        // Assert
        expect(statuses).toEqual(Array(cap).fill(401));
        expect(next.status).toBe(429);
    }, 120_000);

    it('a successful sign-in clears the account-wide counter too', async () => {
        // Arrange: one failure short of the account-wide cap.
        for (let i = 0; i < SIGN_IN_ACCOUNT_LOCKOUT_FACTOR - 1; i++) {
            await fail({ times: MAX_ATTEMPTS, ip: `198.51.100.${i}` });
        }
        await fail({ times: MAX_ATTEMPTS - 1, ip: '198.51.100.100' });

        // Act
        const ok = await signIn({ app, email: TEST_EMAIL, password: TEST_PASSWORD });
        await fail({ times: 1, ip: '198.51.100.101' });
        const after = await signIn({ app, email: TEST_EMAIL, password: TEST_PASSWORD });

        // Assert
        expect(ok.status).toBe(200);
        expect(after.status).toBe(200);
    }, 120_000);
});
