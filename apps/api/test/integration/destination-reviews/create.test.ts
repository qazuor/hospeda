import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

/**
 * Integration: POST /api/v1/protected/destinations/{destinationId}/reviews
 *
 * SPEC-202: userId is derived from the authenticated actor server-side and must NOT be
 * sent in the request body (strict schema -> 400 if present).
 */
describe('POST /api/v1/protected/destinations/{destinationId}/reviews', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/protected/destinations';
    const destinationId = '123e4567-e89b-12d3-a456-426614174000';
    const rating = {
        landscape: 4,
        attractions: 5,
        accessibility: 4,
        safety: 4,
        cleanliness: 5,
        hospitality: 5,
        culturalOffer: 3,
        gastronomy: 4,
        affordability: 3,
        nightlife: 4,
        infrastructure: 4,
        environmentalCare: 5,
        wifiAvailability: 4,
        shopping: 3,
        beaches: 4,
        greenSpaces: 4,
        localEvents: 3,
        weatherSatisfaction: 4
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
        const res = await app.request(`${base}/${destinationId}/reviews`, {
            method: 'POST',
            headers: guestHeaders,
            body: JSON.stringify({
                rating,
                title: 'Great destination',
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
        const res = await app.request(`${base}/${destinationId}/reviews`, {
            method: 'POST',
            headers: {
                ...guestHeaders,
                'x-mock-actor-id': '123e4567-e89b-42d3-a456-426614174099',
                'x-mock-actor-role': 'USER',
                'x-mock-actor-permissions': JSON.stringify(['destination.review.create'])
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
});
