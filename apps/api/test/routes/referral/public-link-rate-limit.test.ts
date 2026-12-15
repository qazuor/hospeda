/**
 * HOS-3056: the referral link limiter counts per IP across EVERY code. Keyed
 * on the path, each code would get its own bucket and cycling codes would
 * defeat the limit.
 */

process.env.HOSPEDA_TESTING_RATE_LIMIT = 'true';

import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            NODE_ENV: 'test',
            HOSPEDA_TESTING_RATE_LIMIT: true,
            HOSPEDA_REDIS_URL: undefined,
            HOSPEDA_SITE_URL: 'https://hospeda.com.ar'
        }
    };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

vi.mock('@repo/service-core', () => ({
    resolveReferralLink: vi.fn().mockResolvedValue({ status: 'INVALID' })
}));

import {
    clearRateLimitStore,
    createPerRouteRateLimitMiddleware
} from '../../../src/middlewares/rate-limit';
import { publicReferralRoutes } from '../../../src/routes/referral';
import { REFERRAL_LINK_RATE_LIMIT } from '../../../src/routes/referral/public/link';

const IP = '203.0.113.7';

function visit(app: Hono, code: string, ip = IP): Promise<Response> {
    return Promise.resolve(
        app.request(`/api/v1/public/referrals/r/${code}`, {
            headers: { 'X-Forwarded-For': ip }
        })
    );
}

describe('referral link rate limit (per IP, not per code)', () => {
    beforeEach(async () => {
        await clearRateLimitStore();
    });

    afterEach(async () => {
        await clearRateLimitStore();
    });

    it('limits the 61st request from one IP even when all 61 codes differ', async () => {
        const app = new Hono();
        app.route('/api/v1/public/referrals', publicReferralRoutes);
        expect(REFERRAL_LINK_RATE_LIMIT.requests).toBe(60);

        for (let i = 0; i < REFERRAL_LINK_RATE_LIMIT.requests; i++) {
            const res = await visit(app, `CODE${i}`);
            expect(res.status).toBe(302);
        }

        const blocked = await visit(app, 'CODE60');
        expect(blocked.status).toBe(429);

        const otherIp = await visit(app, 'CODE61', '203.0.113.8');
        expect(otherIp.status).toBe(302);
    });

    it('control: without bucketKey, distinct paths keep distinct buckets', async () => {
        const app = new Hono();
        app.use('*', createPerRouteRateLimitMiddleware({ requests: 1, windowMs: 60_000 }));
        app.get('/r/:code', (c) => c.text('ok'));

        expect((await app.request('/r/A', { headers: { 'X-Forwarded-For': IP } })).status).toBe(
            200
        );
        expect((await app.request('/r/B', { headers: { 'X-Forwarded-For': IP } })).status).toBe(
            200
        );
        expect((await app.request('/r/A', { headers: { 'X-Forwarded-For': IP } })).status).toBe(
            429
        );
    });
});
