import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

/**
 * Integration: POST /api/v1/protected/accommodations/{accommodationId}/reviews
 *
 * The public tier has no write routes (`POST /api/v1/public/accommodations/:id/reviews`
 * answers 404); reviews are created through the protected tier. userId is derived from
 * the authenticated actor and must NOT be sent in the body (strict schema -> 400).
 */
describe('POST /api/v1/protected/accommodations/{accommodationId}/reviews', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/protected/accommodations';
    const accommodationId = '123e4567-e89b-12d3-a456-426614174000';
    const rating = {
        cleanliness: 4,
        hospitality: 5,
        services: 4,
        accuracy: 4,
        communication: 5,
        location: 5
    };

    const guestHeaders = {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        accept: 'application/json'
    };

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('returns 401 when no authentication is provided', async () => {
        const res = await app.request(`${base}/${accommodationId}/reviews`, {
            method: 'POST',
            headers: guestHeaders,
            body: JSON.stringify({
                rating,
                title: 'Great accommodation',
                content: 'We had a wonderful time visiting this place.'
            })
        });

        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.error.code).toBe('UNAUTHORIZED');
    });

    it('returns 400 when userId is included in the body (strict schema)', async () => {
        // An authenticated actor holding the permission, so the request reaches the
        // body validation step (auth 401 -> permission 403 -> input 400).
        const res = await app.request(`${base}/${accommodationId}/reviews`, {
            method: 'POST',
            headers: {
                ...guestHeaders,
                'x-mock-actor-id': '123e4567-e89b-42d3-a456-426614174099',
                'x-mock-actor-role': 'USER',
                'x-mock-actor-permissions': JSON.stringify(['accommodation.review.create'])
            },
            body: JSON.stringify({
                userId: '123e4567-e89b-12d3-a456-426614174001',
                rating
            })
        });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
    });

    it('answers 404 on the public tier, which has no write routes', async () => {
        const res = await app.request(`/api/v1/public/accommodations/${accommodationId}/reviews`, {
            method: 'POST',
            headers: guestHeaders,
            body: JSON.stringify({ rating })
        });

        expect(res.status).toBe(404);
    });
});
