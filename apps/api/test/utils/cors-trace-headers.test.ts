import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCorsConfig } from '../../src/utils/env-config-helpers';

describe('CORS tracing headers', () => {
    afterEach(() => vi.unstubAllEnvs());

    it.each([
        undefined,
        'Content-Type',
        'Content-Type,Sentry-Trace,Baggage'
    ])('always allows both tracing headers exactly once with header override %s', (override) => {
        vi.stubEnv('API_CORS_ALLOW_HEADERS', override);

        const headers = getCorsConfig().allowHeaders.map((header) => header.toLowerCase());

        expect(headers.filter((header) => header === 'sentry-trace')).toHaveLength(1);
        expect(headers.filter((header) => header === 'baggage')).toHaveLength(1);
    });
});
