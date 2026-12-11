/**
 * @file admin-auth-no-cache.test.ts
 * @description HOS-2766 T-034: the admin Better Auth instance is cookie-bound,
 * exactly like the web one, so its mount path must always reach the origin.
 * A cached `get-session` would hand one operator's session to the next caller.
 */
import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_CACHE_ENDPOINTS } from '../../src/middlewares/cache.constants.js';
import { clearCache, createCacheMiddleware } from '../../src/middlewares/cache.js';

vi.mock('../../src/utils/env.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/env.js')>();
    return {
        ...actual,
        env: { NODE_ENV: 'test' },
        getCacheConfig: () => ({
            enabled: true,
            maxAge: 60,
            staleWhileRevalidate: 30,
            staleIfError: 3600,
            etagEnabled: true,
            lastModifiedEnabled: true
        })
    };
});

describe('Better Auth mount paths are never cached (HOS-2766)', () => {
    beforeEach(() => clearCache());
    afterEach(() => clearCache());

    it('lists both instances in NO_CACHE_ENDPOINTS', () => {
        // Assert
        expect(NO_CACHE_ENDPOINTS).toContain(WEB_AUTH_BASE_PATH);
        expect(NO_CACHE_ENDPOINTS).toContain(ADMIN_AUTH_BASE_PATH);
    });

    it.each([
        WEB_AUTH_BASE_PATH,
        ADMIN_AUTH_BASE_PATH
    ])('never serves %s/get-session from the response cache', async (basePath) => {
        // Arrange
        let executions = 0;
        const app = new Hono();
        app.use('*', createCacheMiddleware());
        app.get(`${basePath}/get-session`, (c) => {
            executions++;
            return c.json({ session: null });
        });

        // Act
        await (await app.request(`${basePath}/get-session`)).text();
        const second = await app.request(`${basePath}/get-session`);

        // Assert
        expect(second.headers.get('x-cache')).not.toBe('HIT');
        expect(executions).toBe(2);
    });
});
