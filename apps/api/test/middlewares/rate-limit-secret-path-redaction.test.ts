/**
 * @file rate-limit-secret-path-redaction.test.ts
 * @description HOS-2754: the global rate limiter runs before the router and logs the
 * request path in two warnings, `rate_limit.unknown_source` and "Rate limit
 * approaching". A burst against the Brevo webhook must not write its secret there.
 *
 * Mutation: going back to `const path = c.req.path` in `rateLimitMiddleware` turns
 * both cases red.
 */
process.env.HOSPEDA_TESTING_RATE_LIMIT = 'true';

import { vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

vi.mock('../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../src/utils/logger', () => ({ apiLogger: mocks.logger }));

vi.mock('../../src/utils/env', () => {
    const getRateLimitConfig = () => ({
        enabled: true,
        windowMs: 60_000,
        maxRequests: 10,
        keyGenerator: 'ip',
        skip: 'none' as const,
        headers: 'standard' as const,
        message: 'Too many requests.',
        trustProxy: true,
        authEnabled: true,
        authWindowMs: 60_000,
        authMaxRequests: 10,
        authMessage: 'Too many requests.',
        publicEnabled: true,
        publicWindowMs: 60_000,
        publicMaxRequests: 10,
        publicMessage: 'Too many requests.',
        adminEnabled: true,
        adminWindowMs: 60_000,
        adminMaxRequests: 10,
        adminMessage: 'Too many requests.',
        webhookEnabled: true,
        webhookWindowMs: 60_000,
        webhookMaxRequests: 10,
        webhookMessage: 'Too many requests.'
    });

    return {
        validateApiEnv: vi.fn(),
        getRateLimitConfig,
        env: {
            NODE_ENV: 'test',
            HOSPEDA_TESTING_RATE_LIMIT: true,
            HOSPEDA_REDIS_URL: undefined,
            HOSPEDA_INTERNAL_REQUEST_SECRET: ''
        }
    };
});

import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearRateLimitStore, rateLimitMiddleware } from '../../src/middlewares/rate-limit';

const SECRET = 'brevo-path-secret-never-log-me-42';
const URL_WITH_SECRET = `http://localhost/api/v1/public/webhooks/brevo/${SECRET}`;

const app = new Hono()
    .use(rateLimitMiddleware)
    .post('/api/v1/public/webhooks/brevo/:token', (c) => c.json({ ok: true }));

const post = (headers: Record<string, string> = {}) =>
    app.request(URL_WITH_SECRET, { method: 'POST', headers });

/** Every warn call, serialised into one searchable string. */
const warnedText = (): string =>
    mocks.logger.warn.mock.calls.map((args) => JSON.stringify(args)).join('\n');

describe('global rate limiter: the Brevo secret never reaches its warnings (HOS-2754)', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        await clearRateLimitStore();
    });

    it('redacts the path in the "unknown source" warning', async () => {
        // Act: no socket and no proxy headers, so the source is "unknown".
        await post();

        // Assert
        expect(mocks.logger.warn).toHaveBeenCalledWith(
            expect.objectContaining({
                event: 'rate_limit.unknown_source',
                path: '/api/v1/public/webhooks/brevo/[redacted]'
            }),
            expect.any(String)
        );
        expect(warnedText()).not.toContain(SECRET);
    });

    it('redacts the path in the "approaching limit" warning of a burst', async () => {
        // Act: past 80% of the limit of 10 from one identified client.
        for (let i = 0; i < 10; i++) {
            await post({ 'cf-connecting-ip': '203.0.113.7' });
        }

        // Assert
        expect(mocks.logger.warn).toHaveBeenCalledWith(
            expect.objectContaining({
                message: expect.stringContaining('Rate limit approaching'),
                path: '/api/v1/public/webhooks/brevo/[redacted]'
            })
        );
        expect(warnedText()).not.toContain(SECRET);
    });
});
