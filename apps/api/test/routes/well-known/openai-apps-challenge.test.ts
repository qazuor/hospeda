/**
 * HOS-2184: `GET /.well-known/openai-apps-challenge` (ChatGPT directory domain
 * verification). Exercised through the real app so the global middleware stack
 * (validation, rate limit, auth, CORS) is covered. The route does not depend on
 * `HOSPEDA_MCP_ENABLED`.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { OPENAI_APPS_CHALLENGE_PATH } from '../../../src/lib/mcp-well-known';
import { env, validateApiEnv } from '../../../src/utils/env';

const TOKEN = 'oai-verify_AbC123-xyz.token';

describe('GET /.well-known/openai-apps-challenge', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    afterEach(() => {
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = undefined;
        env.HOSPEDA_MCP_ENABLED = false;
    });

    it('lives at the API root path', () => {
        expect(OPENAI_APPS_CHALLENGE_PATH).toBe('/.well-known/openai-apps-challenge');
    });

    it('returns the exact token as plain text, uncached', async () => {
        // Arrange
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = TOKEN;
        const app = initApp();

        // Act
        const res = await app.request(OPENAI_APPS_CHALLENGE_PATH, {
            headers: { 'user-agent': 'OpenAI-Verifier' }
        });
        const body = await res.text();

        // Assert
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(body).toBe(TOKEN);
    });

    it('is not blocked by validation for a non-JSON Accept header and no User-Agent', async () => {
        // Arrange
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = TOKEN;
        const app = initApp();

        // Act
        const res = await app.request(OPENAI_APPS_CHALLENGE_PATH, {
            headers: { accept: 'text/plain, */*;q=0.1' }
        });

        // Assert
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(TOKEN);
    });

    it('is served while HOSPEDA_MCP_ENABLED is off', async () => {
        // Arrange
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = TOKEN;
        const app = initApp();

        // Act
        env.HOSPEDA_MCP_ENABLED = false;
        const off = await app.request(OPENAI_APPS_CHALLENGE_PATH);

        // Assert
        expect(off.status).toBe(200);
        expect(await off.text()).toBe(TOKEN);
    });

    it('answers the normal 404 when the token is unset', async () => {
        // Arrange
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = undefined;
        const app = initApp();

        // Act
        const res = await app.request(OPENAI_APPS_CHALLENGE_PATH, {
            headers: { 'user-agent': 'test-client' }
        });

        // Assert
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Route not found' }
        });
    });

    it('answers the normal 404 when the token is an empty string', async () => {
        // Arrange
        env.HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN = '';
        const app = initApp();

        // Act
        const res = await app.request(OPENAI_APPS_CHALLENGE_PATH, {
            headers: { 'user-agent': 'test-client' }
        });

        // Assert
        expect(res.status).toBe(404);
    });
});
