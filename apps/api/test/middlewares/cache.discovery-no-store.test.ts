import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheMiddleware, clearCache } from '../../src/middlewares/cache';
import type { AppBindings } from '../../src/types';

vi.mock('../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/env')>();
    return {
        ...actual,
        get env() {
            return actual.env;
        },
        getCacheConfig: () => ({ enabled: true, maxAge: 60 })
    };
});

const id = 'aaaaaaaa-0000-4000-8000-000000003043';

describe('public listing discovery cache', () => {
    beforeEach(() => clearCache());

    it('does not store a degraded (no-store) discovery response', async () => {
        // Arrange
        let calls = 0;
        const app = new Hono<AppBindings>();
        app.use('*', cacheMiddleware());
        app.get(`/api/v1/public/venues/${id}/similar`, (c) => {
            calls += 1;
            c.header('Cache-Control', 'no-store');
            return c.json({ success: true, data: [] });
        });

        // Act
        await app.request(`/api/v1/public/venues/${id}/similar`);
        await app.request(`/api/v1/public/venues/${id}/similar`);

        // Assert
        expect(calls).toBe(2);
    });

    it('stores a healthy discovery response', async () => {
        // Arrange
        let calls = 0;
        const app = new Hono<AppBindings>();
        app.use('*', cacheMiddleware());
        app.get(`/api/v1/public/experiences/${id}/similar`, (c) => {
            calls += 1;
            return c.json({ success: true, data: [] });
        });

        // Act
        await app.request(`/api/v1/public/experiences/${id}/similar`);
        await app.request(`/api/v1/public/experiences/${id}/similar`);

        // Assert
        expect(calls).toBe(1);
    });
});
