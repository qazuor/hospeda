/**
 * HOS-3128: the venue and experience compare POSTs are reads. They must keep the
 * public cache entry (a tourist comparing must not flush `/public/venues` for
 * everybody), while a real write under the same mount still invalidates it.
 *
 * The rules are mounted with the REAL `mountPublicCacheWriteRules`, so removing
 * either `readOnlyPaths` exception from `PUBLIC_CACHE_WRITE_RULES` fails here.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const evict = vi.hoisted(() => vi.fn());
vi.mock('../../src/middlewares/cache', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/middlewares/cache')>()),
    invalidateCacheByPathPrefix: evict
}));

import { mountPublicCacheWriteRules } from '../../src/middlewares/public-cache-strategy';
import type { AppBindings } from '../../src/types';

function buildApp(status = 200): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    mountPublicCacheWriteRules({ app });
    for (const vertical of ['venues', 'experiences']) {
        const base = `/api/v1/protected/${vertical}`;
        app.post(`${base}/compare`, (c) => c.json({ ok: true }, status as 200));
        app.post(base, (c) => c.json({ ok: true }, status as 200));
    }
    return app;
}

describe.each([
    { vertical: 'venues', evicted: '/api/v1/public/venues' },
    { vertical: 'experiences', evicted: '/api/v1/public/experiences' }
])('public cache vs the $vertical compare POST (HOS-3128)', ({ vertical, evicted }) => {
    beforeEach(() => evict.mockClear());

    it('keeps the public entry after a 2xx compare', async () => {
        const response = await buildApp().request(`/api/v1/protected/${vertical}/compare`, {
            method: 'POST'
        });

        expect(response.status).toBe(200);
        expect(evict).not.toHaveBeenCalled();
    });

    it('still invalidates the public entry after a real write under the same mount', async () => {
        const response = await buildApp().request(`/api/v1/protected/${vertical}`, {
            method: 'POST'
        });

        expect(response.status).toBe(200);
        expect(evict).toHaveBeenCalledWith({ pathPrefix: evicted });
    });
});
