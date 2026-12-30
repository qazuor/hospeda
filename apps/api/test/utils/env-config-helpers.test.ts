/**
 * @file env-config-helpers.test.ts
 * @description Unit tests for the getCorsConfig() helper in env-config-helpers.ts.
 *
 * Verifies that the browser-mutation headers (X-Client-Locale, X-Correlation-ID) are always
 * present in the resolved CORS allowHeaders, even when the env override omits them.
 * X-Idempotency-Key left the list with its enforcer (HOS-1416, HOS-1885 F7).
 *
 * HOS-605: X-Client-Locale joined the same REQUIRED_HEADERS enforcement after
 * its absence broke EVERY cross-origin browser mutation (not just locale
 * resolution) — a non-simple header missing from the preflight allowlist
 * fails the whole request, silently, before it reaches the API. Caught by the
 * E2E listing-editor suite (`listing-owner-03`/`listing-owner-05`), not by a unit test,
 * which is exactly why this file now asserts it directly.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// We import after mutating process.env so each test gets a fresh evaluation.
// Re-import via dynamic import to bypass module cache between env mutations.

const HELPER_PATH = '../../src/utils/env-config-helpers';

describe('getCorsConfig — mandatory retry timing exposure (AC-4.13)', () => {
    afterEach(() => vi.unstubAllEnvs());

    it.each([
        undefined,
        '',
        'Content-Length',
        'retry-after',
        'RETRY-AFTER,retry-after'
    ])('exposes Retry-After exactly once with override %s', async (override) => {
        vi.stubEnv('API_CORS_EXPOSE_HEADERS', override);
        const { getCorsConfig } = await import(HELPER_PATH);
        const headers = getCorsConfig().exposeHeaders.map((header: string) => header.toLowerCase());
        expect(headers.filter((header: string) => header === 'retry-after')).toHaveLength(1);
        expect(headers).toContain('x-correlation-id');
    });
});

describe.each([
    { header: 'X-Client-Locale', reason: 'browser locale signal (HOS-605)' },
    { header: 'X-Correlation-ID', reason: 'correlation sent back by the client (HOS-1424)' },
    { header: 'X-Hospeda-Surface', reason: 'admin panel picks its own session (HOS-2766)' }
])('getCorsConfig — allowHeaders always includes $header ($reason)', ({ header }) => {
    const originalEnv = { ...process.env };
    const lowerHeader = header.toLowerCase();

    beforeEach(() => {
        // Clean up any leftover override between tests
        Reflect.deleteProperty(process.env, 'API_CORS_ALLOW_HEADERS');
    });

    afterEach(() => {
        // Restore original env state
        for (const key of Object.keys(process.env)) {
            if (!(key in originalEnv)) {
                Reflect.deleteProperty(process.env, key);
            }
        }
        Object.assign(process.env, originalEnv);
    });

    it(`includes ${header} when env override omits it`, async () => {
        process.env.API_CORS_ALLOW_HEADERS = 'Content-Type,Authorization';

        // Dynamic import bypasses module-level cache so process.env changes take effect.
        const { getCorsConfig } = await import(HELPER_PATH);
        const config = getCorsConfig();

        const headers = config.allowHeaders as string[];
        const hasRequiredHeader = headers.some((h: string) => h.toLowerCase() === lowerHeader);
        expect(hasRequiredHeader).toBe(true);
    });

    it(`does not add a duplicate ${header} when already present`, async () => {
        process.env.API_CORS_ALLOW_HEADERS = `Content-Type,${header},Authorization`;

        const { getCorsConfig } = await import(HELPER_PATH);
        const config = getCorsConfig();

        const headers = config.allowHeaders as string[];
        const count = headers.filter((h: string) => h.toLowerCase() === lowerHeader).length;
        expect(count).toBe(1);
    });

    it('does not add a duplicate when already present in different case', async () => {
        process.env.API_CORS_ALLOW_HEADERS = `Content-Type,${lowerHeader}`;

        const { getCorsConfig } = await import(HELPER_PATH);
        const config = getCorsConfig();

        const headers = config.allowHeaders as string[];
        const count = headers.filter((h: string) => h.toLowerCase() === lowerHeader).length;
        expect(count).toBe(1);
    });

    it(`includes ${header} with the default (no env override)`, async () => {
        // No API_CORS_ALLOW_HEADERS set — uses the hardcoded default
        const { getCorsConfig } = await import(HELPER_PATH);
        const config = getCorsConfig();

        const headers = config.allowHeaders as string[];
        const hasRequiredHeader = headers.some((h: string) => h.toLowerCase() === lowerHeader);
        expect(hasRequiredHeader).toBe(true);
    });
});

describe('getCorsConfig — exposeHeaders always includes X-Correlation-ID (HOS-1424)', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
        for (const key of Object.keys(process.env)) {
            if (!(key in originalEnv)) {
                Reflect.deleteProperty(process.env, key);
            }
        }
        Object.assign(process.env, originalEnv);
    });

    it('adds it when an env override omits it', async () => {
        process.env.API_CORS_EXPOSE_HEADERS = 'Content-Length';

        const { getCorsConfig } = await import(HELPER_PATH);

        expect(getCorsConfig().exposeHeaders).toEqual([
            'Content-Length',
            'X-Correlation-ID',
            'Retry-After'
        ]);
    });

    it('does not duplicate it when the override already has it in another case', async () => {
        process.env.API_CORS_EXPOSE_HEADERS = 'Content-Length,x-correlation-id';

        const { getCorsConfig } = await import(HELPER_PATH);

        expect(getCorsConfig().exposeHeaders).toEqual([
            'Content-Length',
            'x-correlation-id',
            'Retry-After'
        ]);
    });
});

describe('getRateLimitConfig — protected tier (HOS-186)', () => {
    const originalEnv = { ...process.env };
    const PROTECTED_KEYS = [
        'API_RATE_LIMIT_PROTECTED_ENABLED',
        'API_RATE_LIMIT_PROTECTED_WINDOW_MS',
        'API_RATE_LIMIT_PROTECTED_MAX_REQUESTS',
        'API_RATE_LIMIT_PROTECTED_MESSAGE'
    ];

    beforeEach(() => {
        // The defaults are the contract here (prod/staging set none of these),
        // so a stray local value must not leak into the assertions below.
        for (const key of PROTECTED_KEYS) {
            Reflect.deleteProperty(process.env, key);
        }
    });

    afterEach(() => {
        for (const key of Object.keys(process.env)) {
            if (!(key in originalEnv)) {
                Reflect.deleteProperty(process.env, key);
            }
        }
        Object.assign(process.env, originalEnv);
    });

    it('defaults the protected tier to enabled', async () => {
        const { getRateLimitConfig } = await import(HELPER_PATH);
        expect(getRateLimitConfig().protectedEnabled).toBe(true);
    });

    it('defaults to a generous 2000 req / 15 min IP ceiling (owner decision)', async () => {
        const { getRateLimitConfig } = await import(HELPER_PATH);
        const config = getRateLimitConfig();

        expect(config.protectedMaxRequests).toBe(2000);
        expect(config.protectedWindowMs).toBe(900_000);
    });

    it('lets a single user spend their full per-user burst without touching the IP ceiling', async () => {
        // Regression guard for the bug this fixed: protected traffic fell into
        // the `general` catch-all (100 req / 15 min per IP), so a single user's
        // legitimate burst blew the IP bucket and the 200 req/60s per-user
        // limiter in routes/index.ts could never fire — a signed-in user had
        // LESS budget than an anonymous visitor.
        //
        // The two limits measure different things and must not be compared
        // per-minute: `prot:user` bounds a BURST (200 in any 60s), the IP bucket
        // bounds SUSTAINED volume (2000 over 15 min). What must hold is that one
        // user exhausting their whole burst stays well inside the IP ceiling —
        // it should take many distinct users bursting from one IP to trip it,
        // which is exactly the gross-abuse case it exists to catch.
        const PER_USER_BURST = 200;
        const { getRateLimitConfig } = await import(HELPER_PATH);
        const config = getRateLimitConfig();

        expect(config.protectedMaxRequests).toBeGreaterThan(PER_USER_BURST);
        // Headroom for several CGNAT-shared users bursting at once, not just one.
        expect(config.protectedMaxRequests / PER_USER_BURST).toBeGreaterThanOrEqual(5);
        expect(config.protectedMaxRequests).toBeGreaterThan(config.maxRequests);
    });

    it('honours an operator override', async () => {
        process.env.API_RATE_LIMIT_PROTECTED_MAX_REQUESTS = '5000';

        const { getRateLimitConfig } = await import(HELPER_PATH);
        expect(getRateLimitConfig().protectedMaxRequests).toBe(5000);
    });
});

describe('getCorsConfig — retired X-Idempotency-Key (HOS-1885 F7)', () => {
    afterEach(() => {
        Reflect.deleteProperty(process.env, 'API_CORS_ALLOW_HEADERS');
    });

    it('is not forced into allowHeaders when the override omits it', async () => {
        process.env.API_CORS_ALLOW_HEADERS = 'Content-Type,Authorization';
        const { getCorsConfig } = await import(HELPER_PATH);
        const headers = (getCorsConfig().allowHeaders as string[]).map((h) => h.toLowerCase());
        expect(headers).not.toContain('x-idempotency-key');
    });

    it('is not in the default allowHeaders', async () => {
        Reflect.deleteProperty(process.env, 'API_CORS_ALLOW_HEADERS');
        const { getCorsConfig } = await import(HELPER_PATH);
        const headers = (getCorsConfig().allowHeaders as string[]).map((h) => h.toLowerCase());
        expect(headers).not.toContain('x-idempotency-key');
    });
});

describe('parseCommaSeparated', () => {
    it('returns an empty array for undefined input', async () => {
        const { parseCommaSeparated } = await import(HELPER_PATH);
        expect(parseCommaSeparated(undefined)).toEqual([]);
    });

    it('splits and trims a comma-separated string', async () => {
        const { parseCommaSeparated } = await import(HELPER_PATH);
        expect(parseCommaSeparated('a, b , c')).toEqual(['a', 'b', 'c']);
    });
});
