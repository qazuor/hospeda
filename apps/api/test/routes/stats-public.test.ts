/**
 * Tests for Public Platform Statistics API endpoint
 *
 * Tests the public endpoint for retrieving platform-wide aggregate counts.
 * Verifies public access (no auth required), the exact response shape and the
 * aggregation (reviews are the sum of accommodation and destination reviews).
 *
 * The services are replaced by hoisted stubs so the response schema is reached
 * without a database.
 *
 * Endpoint: GET /api/v1/public/stats
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { counts, mockRating, mockAvatars } = vi.hoisted(() => ({
    counts: {
        accommodations: vi.fn(),
        destinations: vi.fn(),
        events: vi.fn(),
        posts: vi.fn(),
        accommodationReviews: vi.fn(),
        destinationReviews: vi.fn()
    },
    mockRating: vi.fn(),
    mockAvatars: vi.fn()
}));

// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one
// the error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    AccommodationService: class {
        count = counts.accommodations;
    },
    DestinationService: class {
        count = counts.destinations;
    },
    EventService: class {
        count = counts.events;
    },
    PostService: class {
        count = counts.posts;
    },
    AccommodationReviewService: class {
        count = counts.accommodationReviews;
    },
    DestinationReviewService: class {
        count = counts.destinationReviews;
    },
    StatsService: class {
        getGlobalAccommodationAverageRating = mockRating;
        getRecentReviewerAvatars = mockAvatars;
    }
}));

import { initApp } from '../../src/app.js';
import { clearCache } from '../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../src/types.js';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

describe('GET /api/v1/public/stats', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/public/stats';

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        counts.accommodations.mockResolvedValue({ data: { count: 12 } });
        counts.destinations.mockResolvedValue({ data: { count: 5 } });
        counts.events.mockResolvedValue({ data: { count: 7 } });
        counts.posts.mockResolvedValue({ data: { count: 3 } });
        counts.accommodationReviews.mockResolvedValue({ data: { count: 20 } });
        counts.destinationReviews.mockResolvedValue({ data: { count: 4 } });
        mockRating.mockResolvedValue(4.5);
        mockAvatars.mockResolvedValue(['https://example.com/a.jpg', 'https://example.com/b.jpg']);
    });

    describe('Public Access', () => {
        it('answers 200 without authentication', async () => {
            const res = await app.request(base, { method: 'GET', headers: HEADERS });

            expect(res.status).toBe(200);
        });

        it('ignores an invalid Bearer token: it is just a plain user session, not an error', async () => {
            const res = await app.request(base, {
                method: 'GET',
                headers: { ...HEADERS, authorization: 'Bearer invalid-token-value' }
            });

            expect(res.status).toBe(200);
        });
    });

    describe('Response Shape', () => {
        it('returns the aggregate counts, summing both review kinds', async () => {
            const res = await app.request(base, { method: 'GET', headers: HEADERS });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body).toHaveProperty('success', true);
            expect(body.data).toEqual({
                accommodations: 12,
                destinations: 5,
                events: 7,
                posts: 3,
                reviews: 24,
                averageRating: 4.5,
                recentReviewerAvatars: ['https://example.com/a.jpg', 'https://example.com/b.jpg']
            });
        });

        it('reports zero for a count whose service answered without data', async () => {
            counts.events.mockResolvedValue({ error: { code: 'INTERNAL_ERROR', message: 'x' } });

            const res = await app.request(base, { method: 'GET', headers: HEADERS });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.events).toBe(0);
        });
    });

    describe('HTTP Method Restrictions', () => {
        it('answers 404 for POST: the public tier has no write route here', async () => {
            const res = await app.request(base, {
                method: 'POST',
                headers: { ...HEADERS, 'content-type': 'application/json' },
                body: JSON.stringify({})
            });

            expect(res.status).toBe(404);
        });
    });
});
