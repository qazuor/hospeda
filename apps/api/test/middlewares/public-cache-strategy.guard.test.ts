/** @module test/middlewares/public-cache-strategy.guard (HOS-2002) */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_CACHE_ENDPOINTS } from '../../src/middlewares/cache.constants.js';
import { clearCache, createCacheMiddleware } from '../../src/middlewares/cache.js';
import {
    ALL_EVICTED_PREFIXES,
    mountPublicCacheWriteRules,
    PUBLIC_CACHE_STRATEGIES,
    PUBLIC_CACHE_WRITE_RULES
} from '../../src/middlewares/public-cache-strategy.js';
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

describe('PUBLIC_CACHE_ENDPOINTS strategy guard', () => {
    it('declares a strategy with a reason for every cached family', () => {
        for (const family of PUBLIC_CACHE_ENDPOINTS) {
            const declared = PUBLIC_CACHE_STRATEGIES[family];
            expect(declared, `no strategy declared for ${family}`).toBeDefined();
            expect(declared.reason.length, `${family} needs a reason`).toBeGreaterThan(10);
        }
        expect(Object.keys(PUBLIC_CACHE_STRATEGIES).sort()).toEqual(
            [...PUBLIC_CACHE_ENDPOINTS].sort()
        );
    });

    it('wires a writer for every evict-on-write family', () => {
        for (const family of PUBLIC_CACHE_ENDPOINTS) {
            if (PUBLIC_CACHE_STRATEGIES[family].strategy !== 'evict-on-write') continue;
            const covered = ALL_EVICTED_PREFIXES.some((prefix) => family.startsWith(prefix));
            expect(covered, `${family} is evict-on-write but nothing evicts it`).toBe(true);
        }
    });

    it('does not evict ttl-only families from any rule', () => {
        for (const family of PUBLIC_CACHE_ENDPOINTS) {
            if (PUBLIC_CACHE_STRATEGIES[family].strategy !== 'ttl') continue;
            expect(ALL_EVICTED_PREFIXES.some((p) => family.startsWith(p))).toBe(false);
        }
    });

    it('mounts the rules before the first protected router', () => {
        const source = readFileSync(new URL('../../src/routes/index.ts', import.meta.url), 'utf8');
        const mountAt = source.indexOf('mountPublicCacheWriteRules({ app })');
        const firstAt = source.indexOf("app.route('/api/v1/protected/auth'");
        expect(mountAt).toBeGreaterThan(-1);
        expect(mountAt).toBeLessThan(firstAt);
    });
});

describe('catalog write rules evict the cached public reads', () => {
    beforeEach(() => clearCache());
    afterEach(() => clearCache());

    const cases = PUBLIC_CACHE_WRITE_RULES.flatMap((rule) =>
        rule.writeMountPaths.flatMap((mountPath) =>
            rule.evictPrefixes.map((prefix) => ({ mountPath, prefix }))
        )
    );

    it.each(cases)('$mountPath write evicts $prefix', async ({ mountPath, prefix }) => {
        const app = new Hono<AppBindings>();
        app.use('*', createCacheMiddleware());
        app.get(`${prefix}/x`, (c) => c.json({ ok: true }));
        mountPublicCacheWriteRules({ app });
        app.post(`${mountPath}/1`, (c) => c.json({ ok: true }));
        app.post(`${mountPath}/fail`, (c) => c.json({ ok: false }, 500));

        const first = await app.request(`${prefix}/x`);
        await first.text();
        expect((await app.request(`${prefix}/x`)).headers.get('x-cache')).toBe('HIT');

        await app.request(`${mountPath}/fail`, { method: 'POST' });
        expect((await app.request(`${prefix}/x`)).headers.get('x-cache')).toBe('HIT');

        await app.request(`${mountPath}/1`, { method: 'POST' });
        expect((await app.request(`${prefix}/x`)).headers.get('x-cache')).toBe('MISS');
    });
});
