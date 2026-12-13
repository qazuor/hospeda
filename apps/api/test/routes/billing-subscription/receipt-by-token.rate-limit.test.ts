/**
 * @file receipt-by-token.rate-limit.test.ts
 * @description HOS-2765: the public receipt route is rate limited PER CALLER, not per receipt
 * id. The mounted route runs with the real per-route limiter switched on.
 *
 * Mutation: removing `customRateLimit` from `receipt-by-token.ts` turns every case red.
 */
import { vi } from 'vitest';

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
            HOSPEDA_REDIS_URL: undefined
        }
    };
});

const mocks = vi.hoisted(() => ({ readByToken: vi.fn() }));
vi.mock('../../../src/services/payment-receipt/receipt-token-read', () => ({
    readReceiptByAccessToken: mocks.readByToken
}));

import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearRateLimitStore } from '../../../src/middlewares/rate-limit';
import { createErrorHandler } from '../../../src/middlewares/response';
import { publicGetReceiptPdfByTokenRoute } from '../../../src/routes/billing-subscription/public/receipt-by-token';
import type { AppBindings } from '../../../src/types';

const TOKEN = 'A'.repeat(43);
const BUDGET = 20;

function app() {
    const router = new Hono<AppBindings>();
    router.onError(createErrorHandler());
    router.use((ctx, next) => {
        ctx.set('actor', { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] });
        return next();
    });
    router.route('/api/v1/public/billing-subscription', publicGetReceiptPdfByTokenRoute);
    return router;
}

/** One request for a fresh receipt id, from the given trusted IP (or none). */
function call(router: ReturnType<typeof app>, ip?: string) {
    return router.request(
        `/api/v1/public/billing-subscription/receipts/${crypto.randomUUID()}/pdf`,
        { headers: { 'x-receipt-token': TOKEN, ...(ip ? { 'cf-connecting-ip': ip } : {}) } }
    );
}

beforeEach(() => {
    clearRateLimitStore();
    mocks.readByToken.mockReset().mockResolvedValue(null);
});

describe('receipt-by-token rate limit', () => {
    it('does not reset the budget when the receipt id changes', async () => {
        const router = app();
        for (let i = 0; i < BUDGET; i += 1) {
            expect((await call(router, '203.0.113.7')).status).toBe(404);
        }
        // A brand-new receipt id from the same caller is over budget.
        expect((await call(router, '203.0.113.7')).status).toBe(429);
    });

    it('gives a different trusted IP its own budget', async () => {
        const router = app();
        for (let i = 0; i < BUDGET + 1; i += 1) await call(router, '203.0.113.7');
        expect((await call(router, '203.0.113.7')).status).toBe(429);
        expect((await call(router, '203.0.113.8')).status).toBe(404);
    });

    it('shares one budget between callers that carry no IP', async () => {
        const router = app();
        for (let i = 0; i < BUDGET; i += 1) expect((await call(router)).status).toBe(404);
        expect((await call(router)).status).toBe(429);
    });
});
