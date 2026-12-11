import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

/**
 * Integration: GET /accommodations/{accommodationId}/reviews
 */
describe('GET /accommodations/{accommodationId}/reviews', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/public/accommodations';
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('returns 200 with an empty page for an accommodation that has no reviews', async () => {
        const accommodationId = '123e4567-e89b-12d3-a456-426614174000';
        const res = await app.request(`${base}/${accommodationId}/reviews?page=1&pageSize=10`, {
            headers
        });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.items).toEqual([]);
        expect(body.data.pagination.page).toBe(1);
        expect(body.data.pagination.pageSize).toBe(10);
        expect(body.data.pagination.total).toBe(0);
    });

    it('returns 400 for an id that is not a UUID', async () => {
        const res = await app.request(`${base}/not-a-uuid/reviews`, { headers });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
    });
});
