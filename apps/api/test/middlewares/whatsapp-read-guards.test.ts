/**
 * HOS-2709: the budget shared by the three listing WhatsApp reads and the
 * `private, no-store` header on every answer, early errors included.
 *
 * Runs the REAL limiters (in-memory store) on a small app, with a different listing
 * id on every call: a limiter keyed by full path would never trip.
 */

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types';

vi.mock('../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../src/utils/env', () => ({
    env: { NODE_ENV: 'test', HOSPEDA_TESTING_RATE_LIMIT: true, HOSPEDA_REDIS_URL: undefined },
    getRateLimitConfig: () => ({
        enabled: true,
        windowMs: 1000,
        maxRequests: 100,
        keyGenerator: 'ip',
        skip: 'none' as const,
        headers: 'legacy' as const,
        message: 'Too many requests',
        trustProxy: false,
        trustedProxies: [] as readonly string[]
    })
}));

const {
    WHATSAPP_READ_IP_MAX,
    WHATSAPP_READ_USER_MAX,
    createWhatsappReadRateLimits,
    whatsappReadNoStore
} = await import('../../src/middlewares/whatsapp-read-guards.js');

const VERTICALS = ['accommodations', 'venues', 'experiences'] as const;

/** A fresh app: the no-store wrapper on top, the actor from a header, the shared limiters. */
function buildApp() {
    const app = new Hono<AppBindings>();
    app.use(whatsappReadNoStore());
    app.use((c, next) => {
        const actorId = c.req.header('x-test-actor');
        if (actorId) c.set('actor', { id: actorId, roles: ['USER'], permissions: [] } as never);
        return next();
    });
    for (const vertical of VERTICALS) {
        const path = `/api/v1/protected/${vertical}/:id/whatsapp`;
        for (const limiter of createWhatsappReadRateLimits()) app.get(path, limiter);
        app.get(path, (c) => c.json({ ok: true }));
    }
    app.get('/api/v1/public/other', (c) => c.json({ ok: true }));
    return app;
}

let counter = 0;
const uniqueId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const uniqueIp = () => `10.1.${Math.floor(++counter / 250)}.${counter % 250}`;

const read = ({
    app,
    actor,
    ip,
    vertical = 'venues'
}: {
    app: Hono<AppBindings>;
    actor?: string;
    ip: string;
    vertical?: (typeof VERTICALS)[number];
}) =>
    app.request(`/api/v1/protected/${vertical}/${uniqueId()}/whatsapp`, {
        headers: { 'x-forwarded-for': ip, ...(actor ? { 'x-test-actor': actor } : {}) }
    });

describe('shared WhatsApp read budget', () => {
    it('limits one user across listings and verticals, then answers 429 private, no-store', async () => {
        const app = buildApp();
        const actor = uniqueId();

        for (let i = 0; i < WHATSAPP_READ_USER_MAX; i++) {
            const res = await read({
                app,
                actor,
                ip: uniqueIp(),
                vertical: VERTICALS[i % VERTICALS.length]
            });
            expect(res.status).toBe(200);
        }
        const blocked = await read({ app, actor, ip: uniqueIp() });

        expect(blocked.status).toBe(429);
        expect(blocked.headers.get('cache-control')).toBe('private, no-store');
        expect(blocked.headers.get('retry-after')).not.toBeNull();
        // Another user, from another IP, is untouched.
        expect((await read({ app, actor: uniqueId(), ip: uniqueIp() })).status).toBe(200);
    });

    it('limits one IP across users and listings, independently of any user budget', async () => {
        const app = buildApp();
        const ip = uniqueIp();

        for (let i = 0; i < WHATSAPP_READ_IP_MAX; i++) {
            expect((await read({ app, actor: uniqueId(), ip })).status).toBe(200);
        }
        const blocked = await read({ app, actor: uniqueId(), ip });

        expect(blocked.status).toBe(429);
        expect(blocked.headers.get('cache-control')).toBe('private, no-store');
        // A fresh IP for the same kind of user still gets through.
        expect((await read({ app, actor: uniqueId(), ip: uniqueIp() })).status).toBe(200);
    });

    it('does not charge a user budget to a guest', async () => {
        const res = await read({ app: buildApp(), ip: uniqueIp() });

        expect(res.status).toBe(200);
    });
});

describe('private, no-store on every WhatsApp read answer', () => {
    it.each(
        VERTICALS
    )('is set on an early error of %s, answered before the route', async (vertical) => {
        const app = new Hono<AppBindings>();
        app.use(whatsappReadNoStore());
        // An early middleware answering before the route, like auth, a gate or a limiter.
        app.use('/api/v1/protected/*', async (c) => c.json({ success: false }, 401));

        const res = await app.request(`/api/v1/protected/${vertical}/${uniqueId()}/whatsapp`);

        expect(res.status).toBe(401);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
    });

    it('leaves every other path alone', async () => {
        const res = await buildApp().request('/api/v1/public/other');

        expect(res.headers.get('cache-control')).toBeNull();
    });
});
