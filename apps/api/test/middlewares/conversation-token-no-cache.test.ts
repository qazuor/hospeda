/** @module test/middlewares/conversation-token-no-cache (HOS-2779) */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache, createCacheMiddleware } from '../../src/middlewares/cache.js';
import { privateNoStoreMiddleware } from '../../src/middlewares/private-no-store.js';
import type { AppBindings } from '../../src/types.js';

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

const THREAD = '/api/v1/public/conversations/guest/tok-123';

function buildApp(state: { revoked: boolean }): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use('*', createCacheMiddleware());
    const router = new Hono<AppBindings>();
    router.use('*', privateNoStoreMiddleware());
    router.get('/guest/:token', (c) =>
        state.revoked ? c.json({ error: 'TOKEN_REVOKED' }, 401) : c.json({ messages: [] })
    );
    app.route('/api/v1/public/conversations', router);
    return app;
}

describe('token-bound conversation reads', () => {
    beforeEach(() => clearCache());
    afterEach(() => clearCache());

    it('stops answering after the token is revoked, even with caching enabled', async () => {
        const state = { revoked: false };
        const app = buildApp(state);

        const first = await app.request(THREAD);
        expect(first.status).toBe(200);
        await first.text();

        state.revoked = true;
        const second = await app.request(THREAD);

        expect(second.status).toBe(401);
        expect(second.headers.get('x-cache')).not.toBe('HIT');
    });

    it('is never served from the response cache', async () => {
        const app = buildApp({ revoked: false });
        await (await app.request(THREAD)).text();

        expect((await app.request(THREAD)).headers.get('x-cache')).not.toBe('HIT');
    });

    it('answers Cache-Control: private, no-store', async () => {
        const res = await buildApp({ revoked: false }).request(THREAD);

        expect(res.headers.get('cache-control')).toBe('private, no-store');
    });
});

describe('public conversations router wiring', () => {
    it('mounts the private no-store middleware on the whole router', async () => {
        const { readFileSync } = await import('node:fs');
        const source = readFileSync(
            new URL('../../src/routes/conversations/public/index.ts', import.meta.url),
            'utf8'
        );

        expect(source).toContain(".use('*', privateNoStoreMiddleware())");
    });
});
