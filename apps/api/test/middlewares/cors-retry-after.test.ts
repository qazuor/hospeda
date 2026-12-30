import { afterEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../src/app';

describe('application CORS retry timing (AC-4.13)', () => {
    afterEach(() => vi.unstubAllEnvs());

    it.each([
        undefined,
        'Content-Length',
        'RETRY-AFTER,retry-after'
    ])('exposes Retry-After on an actual app response with override %s', async (override) => {
        vi.stubEnv('API_CORS_EXPOSE_HEADERS', override);
        vi.stubEnv('API_CORS_ORIGINS', 'https://web.example.com');
        const response = await initApp().request('/health/live', {
            headers: {
                Origin: 'https://web.example.com',
                'user-agent': 'cors-regression-test/1.0',
                accept: 'application/json'
            }
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://web.example.com');
        const exposed = response.headers
            .get('Access-Control-Expose-Headers')
            ?.toLowerCase()
            .split(',')
            .map((header) => header.trim());
        expect(exposed?.filter((header) => header === 'retry-after')).toHaveLength(1);
        expect(exposed).toContain('x-correlation-id');
        expect((await response.json()).data.alive).toBe(true);
    });
});
