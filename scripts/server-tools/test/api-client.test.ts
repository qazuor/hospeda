/**
 * Unit tests for `resolveApiEndpoint` in `src/lib/api-client.ts`
 * (HOS-1950): `cron-list` / `cron-trigger` must honour `--target`, and a
 * staging run must never reach the prod API URL or carry the prod cookie.
 *
 * Inputs come from process.env via `get()` in lib/env.ts; each test resets
 * the variables it touches.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
    createHospedaApiClient,
    normalizedHostname,
    PROD_API_DEFAULT_URL,
    resolveApiEndpoint
} from '../src/lib/api-client.ts';

const ENV_KEYS_TOUCHED = [
    'HOSPEDA_API_URL',
    'HOPS_ADMIN_COOKIE',
    'HOPS_OPS_TOKEN',
    'HOPS_STAGING_API_URL',
    'HOPS_STAGING_ADMIN_COOKIE',
    'HOPS_STAGING_OPS_TOKEN'
] as const;

let originalEnv: Record<string, string | undefined>;

beforeEach(() => {
    originalEnv = {};
    for (const key of ENV_KEYS_TOUCHED) {
        originalEnv[key] = process.env[key];
        delete process.env[key];
    }
});

afterEach(() => {
    for (const key of ENV_KEYS_TOUCHED) {
        if (originalEnv[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = originalEnv[key];
        }
    }
});

describe('resolveApiEndpoint — staging', () => {
    it('does not use the prod URL or prod cookie for staging', () => {
        // Arrange: the VPS file carries the prod pair AND the staging pair.
        process.env.HOSPEDA_API_URL = 'https://api.hospeda.com.ar';
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        process.env.HOPS_STAGING_API_URL = 'https://staging-api.hospeda.com.ar/';
        process.env.HOPS_STAGING_ADMIN_COOKIE = 'staging-cookie';

        // Act
        const endpoint = resolveApiEndpoint({ target: 'staging' });

        // Assert
        expect(endpoint.baseUrl).toBe('https://staging-api.hospeda.com.ar');
        expect(endpoint.cookie).toBe('staging-cookie');
        expect(endpoint.baseUrl).not.toContain('//api.hospeda.com.ar');
    });

    it('errors (never prod) when no staging URL is configured', () => {
        process.env.HOSPEDA_API_URL = 'https://api.hospeda.com.ar';
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        process.env.HOPS_STAGING_ADMIN_COOKIE = 'staging-cookie';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /HOPS_STAGING_API_URL is not set/
        );
    });

    it('errors when the staging URL points at the prod host', () => {
        process.env.HOPS_STAGING_API_URL = `${PROD_API_DEFAULT_URL}/`;
        process.env.HOPS_STAGING_ADMIN_COOKIE = 'staging-cookie';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });

    it('errors instead of sending a prod credential when staging has none', () => {
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        process.env.HOPS_STAGING_API_URL = 'https://staging-api.hospeda.com.ar';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /HOPS_STAGING_OPS_TOKEN is not set/
        );
    });
});

describe('resolveApiEndpoint — staging URL that is really prod', () => {
    beforeEach(() => {
        process.env.HOPS_STAGING_ADMIN_COOKIE = 'staging-cookie';
    });

    it('rejects the prod host with a trailing root dot', () => {
        process.env.HOPS_STAGING_API_URL = 'https://api.hospeda.com.ar.';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });

    it('rejects the prod host on another port', () => {
        process.env.HOPS_STAGING_API_URL = 'https://api.hospeda.com.ar:8443';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });

    it('rejects the prod host in upper case', () => {
        process.env.HOPS_STAGING_API_URL = 'https://API.Hospeda.com.ar';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });

    it('rejects the public prod default even when HOSPEDA_API_URL points elsewhere', () => {
        process.env.HOSPEDA_API_URL = 'http://hospeda-api-prod.internal:3001';
        process.env.HOPS_STAGING_API_URL = 'https://api.hospeda.com.ar';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });

    it('rejects the configured prod host when it is not the public default', () => {
        process.env.HOSPEDA_API_URL = 'http://hospeda-api-prod.internal:3001';
        process.env.HOPS_STAGING_API_URL = 'https://hospeda-api-prod.internal.';

        expect(() => resolveApiEndpoint({ target: 'staging' })).toThrow(
            /same host as the prod API/
        );
    });
});

describe('normalizedHostname', () => {
    it('lower-cases, drops the port and the trailing dot', () => {
        expect(normalizedHostname('https://API.Hospeda.com.ar.:8443/x')).toBe('api.hospeda.com.ar');
    });
});

describe('resolveApiEndpoint — prod (back-compat)', () => {
    it('defaults to the public prod URL', () => {
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';

        const endpoint = resolveApiEndpoint({ target: 'prod' });

        expect(endpoint.baseUrl).toBe(PROD_API_DEFAULT_URL);
        expect(endpoint.cookie).toBe('prod-cookie');
    });

    it('honours HOSPEDA_API_URL and ignores the staging variables', () => {
        process.env.HOSPEDA_API_URL = 'https://api.example.test/';
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        process.env.HOPS_STAGING_API_URL = 'https://staging-api.hospeda.com.ar';
        process.env.HOPS_STAGING_ADMIN_COOKIE = 'staging-cookie';

        const endpoint = resolveApiEndpoint({ target: 'prod' });

        expect(endpoint.baseUrl).toBe('https://api.example.test');
        expect(endpoint.cookie).toBe('prod-cookie');
    });
});

describe('ops token (HOS-4504)', () => {
    const originalFetch = globalThis.fetch;
    let sent: Headers[];

    /** Answers each request with the next status and records the headers it carried. */
    const stubApi = (...statuses: readonly number[]): void => {
        sent = [];
        globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
            const status = statuses[sent.length] ?? 500;
            sent.push(new Headers(init?.headers));
            const body =
                status === 200
                    ? { success: true, data: { ok: true } }
                    : { success: false, error: { code: 'UNAUTHORIZED', message: 'nope' } };
            return new Response(JSON.stringify(body), { status });
        }) as typeof fetch;
    };

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it('sends only the token, with no cookie configured', async () => {
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        stubApi(200);

        await createHospedaApiClient({ target: 'prod' }).get('/api/v1/admin/cron');

        expect(sent).toHaveLength(1);
        expect(sent[0]?.get('authorization')).toBe('Bearer prod-token');
        expect(sent[0]?.has('cookie')).toBe(false);
    });

    it('uses the staging token for staging, never the prod one', async () => {
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        process.env.HOPS_STAGING_API_URL = 'https://staging-api.hospeda.com.ar';
        process.env.HOPS_STAGING_OPS_TOKEN = 'staging-token';
        stubApi(200);

        await createHospedaApiClient({ target: 'staging' }).post('/api/v1/admin/cron/demo');

        expect(sent[0]?.get('authorization')).toBe('Bearer staging-token');
    });

    it('retries once with the cookie after a 401', async () => {
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        stubApi(401, 200);

        await createHospedaApiClient({ target: 'prod' }).get('/api/v1/admin/cron');

        expect(sent).toHaveLength(2);
        expect(sent[1]?.get('cookie')).toBe('prod-cookie');
        expect(sent[1]?.has('authorization')).toBe(false);
    });

    it('does not retry a failure other than 401, which may have run the job', async () => {
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        process.env.HOPS_ADMIN_COOKIE = 'prod-cookie';
        stubApi(500, 200);

        const call = createHospedaApiClient({ target: 'prod' }).post('/api/v1/admin/cron/demo');

        await expect(call).rejects.toThrow();
        expect(sent).toHaveLength(1);
    });

    it('names the key to fix when the token is rejected', async () => {
        process.env.HOPS_OPS_TOKEN = 'prod-token';
        stubApi(401);

        const call = createHospedaApiClient({ target: 'prod' }).get('/api/v1/admin/cron');

        await expect(call).rejects.toThrow(/rejected HOPS_OPS_TOKEN\./);
    });

    it('names the token key when prod has no credential', () => {
        expect(() => resolveApiEndpoint({ target: 'prod' })).toThrow(/HOPS_OPS_TOKEN is not set/);
    });
});
