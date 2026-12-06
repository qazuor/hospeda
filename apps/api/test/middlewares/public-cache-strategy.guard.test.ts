/** @module test/middlewares/public-cache-strategy.guard (HOS-2002) */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountAccommodationCacheInvalidation } from '../../src/middlewares/accommodation-cache-invalidation.js';
import { PUBLIC_CACHE_ENDPOINTS } from '../../src/middlewares/cache.constants.js';
import { clearCache, createCacheMiddleware } from '../../src/middlewares/cache.js';
import { eventOrganizerCacheInvalidationMiddleware } from '../../src/middlewares/event-organizer-cache-invalidation.js';
import { mountPartnerCacheInvalidation } from '../../src/middlewares/partner-cache-invalidation.js';
import {
    ALL_EVICTED_PREFIXES,
    mountPublicCacheWriteRules,
    PUBLIC_CACHE_STRATEGIES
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
        // The admin content routers are registered through the function the router test mounts.
        const adminAt = source.indexOf('mountAdminContentRoutes({ app })');
        expect(adminAt).toBeGreaterThan(mountAt);
    });
});

/**
 * Independent expectation (NOT derived from the rule table): which public
 * family each write mount must leave fresh, including data embedded from other
 * entities. Adding a dependency to the product means adding it here too.
 */
const EXPECTED_DEPENDENCIES: ReadonlyArray<{
    readonly write: string;
    /** Real HTTP method of the production route; PATCH when omitted. */
    readonly method?: 'PATCH' | 'POST';
    readonly mustEvict: readonly string[];
}> = [
    { write: '/api/v1/admin/accommodations/123', mustEvict: ['/api/v1/public/accommodations/x'] },
    {
        write: '/api/v1/protected/accommodations/123',
        mustEvict: ['/api/v1/public/accommodations/x']
    },
    {
        write: '/api/v1/admin/destinations/123',
        mustEvict: ['/api/v1/public/destinations/x', '/api/v1/public/accommodations/x']
    },
    {
        write: '/api/v1/admin/attractions/123',
        mustEvict: ['/api/v1/public/attractions/x', '/api/v1/public/destinations/x']
    },
    { write: '/api/v1/admin/points-of-interest/123', mustEvict: ['/api/v1/public/destinations/x'] },
    { write: '/api/v1/admin/events/123', mustEvict: ['/api/v1/public/events/x'] },
    { write: '/api/v1/protected/events/123', mustEvict: ['/api/v1/public/events/x'] },
    {
        write: '/api/v1/admin/event-locations/123',
        mustEvict: ['/api/v1/public/event-locations/x', '/api/v1/public/events/x']
    },
    {
        write: '/api/v1/admin/event-organizers/123',
        mustEvict: ['/api/v1/public/event-organizers/x', '/api/v1/public/events/x']
    },
    {
        write: '/api/v1/admin/posts/123',
        mustEvict: ['/api/v1/public/posts/x', '/api/v1/public/posts/tags/x']
    },
    { write: '/api/v1/admin/posts/tags/123', mustEvict: ['/api/v1/public/posts/tags/x'] },
    {
        write: '/api/v1/admin/amenities/123',
        mustEvict: ['/api/v1/public/amenities/x', '/api/v1/public/accommodations/x']
    },
    {
        write: '/api/v1/admin/features/123',
        mustEvict: ['/api/v1/public/features/x', '/api/v1/public/accommodations/x']
    },
    {
        write: '/api/v1/protected/owner-promotions/123',
        mustEvict: ['/api/v1/public/accommodations/x']
    },
    { write: '/api/v1/admin/exchange-rates/123', mustEvict: ['/api/v1/public/exchange-rates/x'] },
    { write: '/api/v1/admin/partners/123', mustEvict: ['/api/v1/public/partners/x'] },
    { write: '/api/v1/admin/partner-types/123', mustEvict: ['/api/v1/public/partners/x'] },
    { write: '/api/v1/admin/users/123', mustEvict: ['/api/v1/public/authors/x'] },
    { write: '/api/v1/protected/users/123', mustEvict: ['/api/v1/public/authors/x'] },
    { write: '/api/v1/protected/profile/complete', mustEvict: ['/api/v1/public/authors/x'] },
    // Comment moderation changes the public thread of its post or event.
    {
        write: '/api/v1/admin/comments/123/moderation',
        mustEvict: ['/api/v1/public/posts/x/comments', '/api/v1/public/events/x/comments']
    },
    { write: '/api/v1/protected/comments/123', mustEvict: ['/api/v1/public/posts/x/comments'] },
    // Publishing or unpublishing content changes who is an eligible public author.
    {
        write: '/api/v1/admin/posts/123/publish-state',
        method: 'POST',
        mustEvict: ['/api/v1/public/authors/x']
    },
    {
        write: '/api/v1/admin/events/123/publish-state',
        method: 'POST',
        mustEvict: ['/api/v1/public/authors/x']
    },
    {
        write: '/api/v1/protected/events/123/publish-state',
        method: 'POST',
        mustEvict: ['/api/v1/public/authors/x']
    }
];

/** Read-only POSTs that must keep a warmed cache. */
const READ_ONLY_POSTS: readonly { readonly write: string; readonly warm: string }[] = [
    { write: '/api/v1/admin/destinations/batch', warm: '/api/v1/public/destinations/x' },
    { write: '/api/v1/admin/events/batch', warm: '/api/v1/public/events/x' },
    { write: '/api/v1/admin/posts/batch', warm: '/api/v1/public/posts/x' },
    { write: '/api/v1/admin/users/batch', warm: '/api/v1/public/authors/x' },
    { write: '/api/v1/admin/amenities/batch', warm: '/api/v1/public/amenities/x' },
    { write: '/api/v1/admin/points-of-interest/batch', warm: '/api/v1/public/destinations/x' },
    { write: '/api/v1/admin/accommodations/batch', warm: '/api/v1/public/accommodations/x' },
    { write: '/api/v1/admin/attractions/batch', warm: '/api/v1/public/attractions/x' },
    { write: '/api/v1/admin/features/batch', warm: '/api/v1/public/features/x' },
    // Not public-author data: push-token registration and per-user settings.
    { write: '/api/v1/protected/profile/push-token', warm: '/api/v1/public/authors/x' },
    { write: '/api/v1/protected/profile/set-password', warm: '/api/v1/public/authors/x' },
    { write: '/api/v1/protected/users/me/newsletter/toggle', warm: '/api/v1/public/authors/x' },
    { write: '/api/v1/protected/users/me/tour-progress', warm: '/api/v1/public/authors/x' }
];

function buildApp(): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use('*', createCacheMiddleware());
    app.get('/api/v1/public/*', (c) => c.json({ ok: true }));
    mountAccommodationCacheInvalidation({ app });
    mountPartnerCacheInvalidation({ app });
    mountPublicCacheWriteRules({ app });
    // Organizer routers carry their own middleware; mirror it on the real paths.
    app.use('/api/v1/admin/event-organizers/*', eventOrganizerCacheInvalidationMiddleware());
    app.post('/api/v1/*', (c) => c.json({ ok: true }));
    app.patch('/api/v1/*', (c) => c.json({ ok: true }));
    return app;
}

async function warm(app: Hono<AppBindings>, path: string): Promise<void> {
    await (await app.request(path)).text();
    expect((await app.request(path)).headers.get('x-cache')).toBe('HIT');
}

describe('write -> public read dependencies (independent expectations)', () => {
    beforeEach(() => clearCache());
    afterEach(() => clearCache());

    const cases = EXPECTED_DEPENDENCIES.flatMap(({ write, method = 'PATCH', mustEvict }) =>
        mustEvict.map((read) => ({ write, method, read }))
    );

    it.each(cases)('$method $write evicts $read', async ({ write, method, read }) => {
        const app = buildApp();
        await warm(app, read);

        const res = await app.request(write, { method });

        expect(res.status).toBe(200);
        expect((await app.request(read)).headers.get('x-cache')).toBe('MISS');
    });

    it.each(READ_ONLY_POSTS)('POST $write keeps the warmed cache', async ({
        write,
        warm: read
    }) => {
        const app = buildApp();
        await warm(app, read);

        const res = await app.request(write, { method: 'POST' });

        expect(res.status).toBe(200);
        expect((await app.request(read)).headers.get('x-cache')).toBe('HIT');
    });

    it('a failed write keeps the warmed cache', async () => {
        const app = new Hono<AppBindings>();
        app.use('*', createCacheMiddleware());
        app.get('/api/v1/public/*', (c) => c.json({ ok: true }));
        mountPublicCacheWriteRules({ app });
        app.patch('/api/v1/*', (c) => c.json({ ok: false }, 500));
        await warm(app, '/api/v1/public/destinations/x');

        await app.request('/api/v1/admin/destinations/1', { method: 'PATCH' });

        expect((await app.request('/api/v1/public/destinations/x')).headers.get('x-cache')).toBe(
            'HIT'
        );
    });
});
