/**
 * Write budget of the guest's venue reservation request (HOS-2275, spec 6.5):
 * five per hour, per account.
 */

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types';

process.env.HOSPEDA_TESTING_RATE_LIMIT = 'true';

vi.mock('../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../src/utils/env', () => ({
    env: {
        NODE_ENV: 'test',
        HOSPEDA_TESTING_RATE_LIMIT: true,
        HOSPEDA_REDIS_URL: undefined
    },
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
    VENUE_RESERVATION_REQUEST_MAX,
    VENUE_RESERVATION_REQUEST_WINDOW_MS,
    venueReservationRequestRateLimit
} = await import('../../src/middlewares/venue-reservation-rate-limits');

function buildApp(actorId: string) {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', { id: actorId } as never);
        return next();
    });
    app.post('/request', venueReservationRequestRateLimit, (c) => c.json({ ok: true }));
    return app;
}

describe('venue reservation request rate limit', () => {
    it('pins the budget at five per hour', () => {
        expect(VENUE_RESERVATION_REQUEST_MAX).toBe(5);
        expect(VENUE_RESERVATION_REQUEST_WINDOW_MS).toBe(3_600_000);
    });

    it('lets five requests through and refuses the sixth with 429', async () => {
        // Arrange
        const app = buildApp('aaaaaaaa-aaaa-4aaa-8aaa-000000000001');

        // Act
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) {
            statuses.push((await app.request('/request', { method: 'POST' })).status);
        }

        // Assert
        expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });

    it('charges each account separately', async () => {
        // Arrange
        const spender = buildApp('bbbbbbbb-bbbb-4bbb-8bbb-000000000002');
        for (let i = 0; i < 5; i++) await spender.request('/request', { method: 'POST' });

        // Act
        const other = await buildApp('cccccccc-cccc-4ccc-8ccc-000000000003').request('/request', {
            method: 'POST'
        });

        // Assert
        expect(other.status).toBe(200);
    });
});
