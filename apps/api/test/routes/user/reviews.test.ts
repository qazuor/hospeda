/**
 * Tests for GET /api/v1/protected/users/me/reviews (list user reviews).
 *
 * The review services and the listing models are replaced by hoisted spies, so every status
 * here is derived from the route code: auth (401), query validation (400), which services
 * the `type` filter reaches, the enrichment of each review with its parent listing, and the
 * service-error mapping.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { accReviews, destReviews, accModel, destModel } = vi.hoisted(() => ({
    accReviews: { listByUser: vi.fn() },
    destReviews: { listByUser: vi.fn() },
    accModel: { findByIds: vi.fn() },
    destModel: { findByIds: vi.fn() }
}));

// `ServiceError` is aligned with the copy the error mapper checks: in the unit vitest
// config `@repo/service-core` and `@repo/service-core/types` load two copies, and a refusal
// thrown by the route would otherwise map to 500 (same note as ai/chat-route.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AccommodationReviewService: vi.fn().mockImplementation(function () {
        return accReviews;
    }),
    DestinationReviewService: vi.fn().mockImplementation(function () {
        return destReviews;
    })
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    AccommodationModel: vi.fn().mockImplementation(function () {
        return accModel;
    }),
    DestinationModel: vi.fn().mockImplementation(function () {
        return destModel;
    })
}));

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GONE_ACC_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REVIEW_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const UA = { 'user-agent': 'vitest', accept: 'application/json' } as const;
const userHeaders = {
    ...UA,
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': JSON.stringify([])
};

/** An accommodation review that satisfies `AccommodationReviewListItemSchema`. */
const makeAccReview = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    id: REVIEW_ID,
    accommodationId: ACC_ID,
    userId: ACTOR_ID,
    rating: {
        cleanliness: 5,
        hospitality: 5,
        services: 5,
        accuracy: 5,
        communication: 5,
        location: 5
    },
    title: 'Muy bueno',
    content: 'Una estadia excelente, volveria.',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides
});

describe('GET /api/v1/protected/users/me/reviews (list user reviews)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/users/me/reviews';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        accReviews.listByUser.mockReset();
        destReviews.listByUser.mockReset();
        accModel.findByIds.mockReset();
        destModel.findByIds.mockReset();
        accReviews.listByUser.mockResolvedValue({
            data: { accommodationReviews: [], total: 0 }
        });
        destReviews.listByUser.mockResolvedValue({
            data: { data: [], pagination: { total: 0 } }
        });
        accModel.findByIds.mockResolvedValue([]);
        destModel.findByIds.mockResolvedValue([]);
    });

    const get = (path: string, headers: Record<string, string> = userHeaders) =>
        app.request(path, { method: 'GET', headers });

    it('answers 401 to a guest and never reaches a service', async () => {
        const res = await get(base, UA);

        expect(res.status).toBe(401);
        expect(accReviews.listByUser).not.toHaveBeenCalled();
        expect(destReviews.listByUser).not.toHaveBeenCalled();
    });

    it('answers 400 MISSING_REQUIRED_HEADER when user-agent is absent', async () => {
        const res = await get(base, { accept: 'application/json' });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('MISSING_REQUIRED_HEADER');
    });

    it('answers 200 with accommodationReviews, destinationReviews and totals', async () => {
        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({
            accommodationReviews: [],
            destinationReviews: [],
            totals: { accommodationReviews: 0, destinationReviews: 0, total: 0 }
        });
    });

    it('queries both services for the actor by default (type=all)', async () => {
        const res = await get(`${base}?type=all`);

        expect(res.status).toBe(200);
        expect(accReviews.listByUser).toHaveBeenCalledOnce();
        expect(destReviews.listByUser).toHaveBeenCalledOnce();
        expect(accReviews.listByUser.mock.calls[0]?.[1]).toMatchObject({ userId: ACTOR_ID });
    });

    it('type=accommodation only queries the accommodation reviews', async () => {
        const res = await get(`${base}?type=accommodation`);

        expect(res.status).toBe(200);
        expect(accReviews.listByUser).toHaveBeenCalledOnce();
        expect(destReviews.listByUser).not.toHaveBeenCalled();
    });

    it('type=destination only queries the destination reviews', async () => {
        const res = await get(`${base}?type=destination`);

        expect(res.status).toBe(200);
        expect(destReviews.listByUser).toHaveBeenCalledOnce();
        expect(accReviews.listByUser).not.toHaveBeenCalled();
    });

    it('answers 400 on an invalid type value, before any service', async () => {
        const res = await get(`${base}?type=invalid_type`);

        expect(res.status).toBe(400);
        expect(accReviews.listByUser).not.toHaveBeenCalled();
        expect(destReviews.listByUser).not.toHaveBeenCalled();
    });

    it('forwards page and pageSize to the services', async () => {
        const res = await get(`${base}?page=2&pageSize=5`);

        expect(res.status).toBe(200);
        expect(accReviews.listByUser.mock.calls[0]?.[1]).toMatchObject({ page: 2, pageSize: 5 });
        expect(destReviews.listByUser.mock.calls[0]?.[1]).toMatchObject({ page: 2, pageSize: 5 });
    });

    it('answers 400 on page=0', async () => {
        const res = await get(`${base}?page=0`);

        expect(res.status).toBe(400);
        expect(accReviews.listByUser).not.toHaveBeenCalled();
    });

    it('enriches each accommodation review with its listing and flags a deleted one', async () => {
        accReviews.listByUser.mockResolvedValue({
            data: {
                accommodationReviews: [
                    makeAccReview(),
                    makeAccReview({ id: GONE_ACC_ID, accommodationId: GONE_ACC_ID })
                ],
                total: 2
            }
        });
        accModel.findByIds.mockResolvedValue([
            { id: ACC_ID, name: 'Cabana Sol', slug: 'cabana-sol', deletedAt: null }
        ]);

        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        const [live, gone] = body.data.accommodationReviews;
        expect(live).toMatchObject({
            accommodationName: 'Cabana Sol',
            accommodationSlug: 'cabana-sol',
            accommodationGone: false
        });
        expect(gone).toMatchObject({
            accommodationName: null,
            accommodationSlug: null,
            accommodationGone: true
        });
        expect(body.data.totals).toEqual({
            accommodationReviews: 2,
            destinationReviews: 0,
            total: 2
        });
        expect(accModel.findByIds).toHaveBeenCalledWith([ACC_ID, GONE_ACC_ID]);
    });

    it('maps a service INTERNAL_ERROR to 500 INTERNAL_ERROR', async () => {
        accReviews.listByUser.mockResolvedValue({
            error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
        });

        const res = await get(base);

        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.error.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });
});
