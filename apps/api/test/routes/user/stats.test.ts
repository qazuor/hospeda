/**
 * Tests for GET /api/v1/protected/users/me/stats.
 *
 * The bookmark and review services and the account plan summary (which reads the DB) are
 * replaced by hoisted spies, so every status here is derived from the route code: auth
 * (401), the aggregated 200 shape, and the service-error mapping.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { bookmarks, accReviews, destReviews, planSummary } = vi.hoisted(() => ({
    bookmarks: { countBookmarksForUser: vi.fn() },
    accReviews: { listByUser: vi.fn() },
    destReviews: { listByUser: vi.fn() },
    planSummary: vi.fn()
}));

// `ServiceError` is aligned with the copy the error mapper checks: in the unit vitest
// config `@repo/service-core` and `@repo/service-core/types` load two copies, and a refusal
// thrown by the route would otherwise map to 500 (same note as ai/chat-route.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    UserBookmarkService: vi.fn().mockImplementation(function () {
        return bookmarks;
    }),
    AccommodationReviewService: vi.fn().mockImplementation(function () {
        return accReviews;
    }),
    DestinationReviewService: vi.fn().mockImplementation(function () {
        return destReviews;
    })
}));

vi.mock('../../../src/routes/user/protected/stats-plan-summary', () => ({
    readAccountPlanSummary: planSummary
}));

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const UA = { 'user-agent': 'vitest', accept: 'application/json' } as const;
const userHeaders = {
    ...UA,
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': JSON.stringify([])
};

describe('GET /api/v1/protected/users/me/stats (user statistics)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/users/me/stats';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        bookmarks.countBookmarksForUser.mockReset();
        accReviews.listByUser.mockReset();
        destReviews.listByUser.mockReset();
        planSummary.mockReset();
        bookmarks.countBookmarksForUser.mockResolvedValue({ data: { count: 7 } });
        accReviews.listByUser.mockResolvedValue({ data: { accommodationReviews: [], total: 3 } });
        destReviews.listByUser.mockResolvedValue({ data: { data: [], pagination: { total: 2 } } });
        planSummary.mockResolvedValue({
            plan: null,
            activeSubscriptionsCount: 0,
            subscriptions: []
        });
    });

    const get = (path: string, headers: Record<string, string> = userHeaders) =>
        app.request(path, { method: 'GET', headers });

    it('answers 401 to a guest and never reaches a service', async () => {
        const res = await get(base, UA);

        expect(res.status).toBe(401);
        expect(bookmarks.countBookmarksForUser).not.toHaveBeenCalled();
        expect(planSummary).not.toHaveBeenCalled();
    });

    it('answers 400 MISSING_REQUIRED_HEADER when user-agent is absent', async () => {
        const res = await get(base, { accept: 'application/json' });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('MISSING_REQUIRED_HEADER');
    });

    it('answers 200 with bookmarkCount, reviewCount (sum of both services) and the plan summary', async () => {
        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({
            bookmarkCount: 7,
            reviewCount: 5,
            plan: null,
            activeSubscriptionsCount: 0,
            subscriptions: []
        });
        expect(bookmarks.countBookmarksForUser.mock.calls[0]?.[1]).toEqual({ userId: ACTOR_ID });
        expect(planSummary).toHaveBeenCalledOnce();
        expect(planSummary.mock.calls[0]?.[0]).toMatchObject({ userId: ACTOR_ID });
    });

    it('ignores unexpected query params (the route declares none): 200, not 400', async () => {
        const res = await get(`${base}?foo=bar&unknown=param`);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.bookmarkCount).toBe(7);
    });

    it('maps a bookmark-count service error to its status and stops there', async () => {
        bookmarks.countBookmarksForUser.mockResolvedValue({
            error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
        });

        const res = await get(base);

        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(planSummary).not.toHaveBeenCalled();
    });
});
