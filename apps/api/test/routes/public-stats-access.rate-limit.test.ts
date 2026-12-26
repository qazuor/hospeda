/**
 * HOS-3217 F2 (AC-31): more than 20 requests a minute from one IP to the access
 * endpoints answer 429. The per-route limiter is bypassed under NODE_ENV=test
 * unless HOSPEDA_TESTING_RATE_LIMIT is on, so this file turns it on.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.HOSPEDA_TESTING_RATE_LIMIT = 'true';

vi.mock('../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../src/utils/env', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../src/utils/env')>();
    return {
        ...original,
        env: {
            ...original.env,
            NODE_ENV: 'test',
            HOSPEDA_TESTING_RATE_LIMIT: true,
            HOSPEDA_REDIS_URL: undefined
        }
    };
});

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('../../src/lib/public-stats-live.js', () => ({
    getPublicStatsLiveService: () => ({ getDetail: vi.fn() })
}));
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return {
        ...actual,
        getActorFromContext: () => ({
            id: '00000000-0000-4000-8000-000000000000',
            roles: ['GUEST'],
            permissions: [],
            emailVerified: false,
            _isSystemActor: false
        })
    };
});

describe('public stats access rate limit (AC-31)', () => {
    // The limiter counts per clock minute: a run that crosses one splits the count in two.
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shares ONE bucket across /session, /query and /query/: request 21 is a 429', async () => {
        const { createRouter } = await import('../../src/utils/create-app');
        const { createErrorHandler } = await import('../../src/middlewares/response');
        const { publicStatsAccessRoutes } = await import(
            '../../src/routes/public-stats-access/public/index.js'
        );
        const app = createRouter();
        app.onError(createErrorHandler());
        app.route('/api/v1/public/stats-access', publicStatsAccessRoutes);

        const paths = ['/session', '/query', '/query/'] as const;
        const statuses: number[] = [];
        for (let i = 0; i < 22; i++) {
            const path = paths[i % paths.length] as string;
            const body =
                path === '/session'
                    ? { token: 'hst_does_not_exist_at_all_does_not_exist' }
                    : {
                          token: 'hst_does_not_exist_at_all_does_not_exist',
                          scope: 'all',
                          from: '2026-12-01',
                          to: '2026-12-10'
                      };
            const response = await app.request(`/api/v1/public/stats-access${path}`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest',
                    'x-forwarded-for': '203.0.113.7'
                },
                body: JSON.stringify(body)
            });
            statuses.push(response.status);
        }
        expect(statuses.slice(0, 20).every((s) => s === 404)).toBe(true);
        expect(statuses.slice(20)).toEqual([429, 429]);
    });
});
