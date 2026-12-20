/**
 * HOS-2274: the sign-up route is limited to 10 per hour per user.
 *
 * Runs the REAL limiter (in-memory store) mounted on the real route, with the
 * service mocked.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const mocks = vi.hoisted(() => ({ register: vi.fn() }));

vi.mock('../../../src/utils/redis', () => ({
    getRedisClient: vi.fn().mockResolvedValue(undefined),
    disconnectRedis: vi.fn().mockResolvedValue(undefined),
    resetRedisState: vi.fn()
}));

vi.mock('../../../src/utils/env', async (importActual) => {
    const actual = await importActual<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: new Proxy(actual.env ?? {}, {
            get: (target, key) =>
                key === 'HOSPEDA_TESTING_RATE_LIMIT'
                    ? true
                    : key === 'NODE_ENV'
                      ? 'test'
                      : (target as Record<string | symbol, unknown>)[key]
        })
    };
});

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueGuestListService: class {
            register = mocks.register;
        }
    };
});

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedRegisterGuestListEntryRoute } = await import(
    '../../../src/routes/venue-guest-list/tourist.js'
);
const { clearSlidingWindowStore } = await import('../../../src/middlewares/rate-limit.js');
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const body = JSON.stringify({
    eventId: '33333333-3333-4333-8333-333333333333',
    date: '2099-03-06',
    companions: 0
});

const appFor = (actorId: string) => {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: actorId,
            roles: [],
            permissions: [],
            emailVerified: true
        } as never);
        return next();
    });
    app.route('/', protectedRegisterGuestListEntryRoute);
    return app;
};

const post = (app: ReturnType<typeof appFor>) =>
    app.request('/', { method: 'POST', headers: { 'content-type': 'application/json' }, body });

beforeEach(() => {
    clearSlidingWindowStore();
    mocks.register.mockResolvedValue({
        data: {
            id: '55555555-5555-4555-8555-555555555555',
            status: 'CONFIRMED',
            occurrenceDate: '2099-03-06',
            partySize: 1,
            shortCode: 'ABCD2345',
            canCancel: true,
            eventId: '33333333-3333-4333-8333-333333333333',
            eventTitle: 'Noche',
            startTime: '23:00',
            venueId: '22222222-2222-4222-8222-222222222222',
            venueName: 'Bar',
            venueSlug: 'bar'
        }
    });
});

describe('POST guest-list-entries rate limit', () => {
    it('lets 10 sign-ups through per hour and refuses the 11th with 429, per user', async () => {
        const app = appFor('11111111-1111-4111-8111-111111111111');
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) statuses.push((await post(app)).status);

        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
        expect(statuses[10]).toBe(429);

        const other = await post(appFor('22222222-2222-4222-8222-222222222222'));
        expect(other.status).toBe(201);
    });
});
