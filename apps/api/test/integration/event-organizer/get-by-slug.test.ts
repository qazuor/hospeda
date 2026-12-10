import { randomUUID } from 'node:crypto';
import { eventOrganizers, getDb } from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

describe('GET /event-organizers/slug/:slug', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/public/event-organizers';
    const headers = { 'user-agent': 'vitest' };

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    afterEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('returns 404 for a well-formed slug that matches nothing', async () => {
        const res = await app.request(`${base}/slug/sample-organizer`, { headers });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
    });

    it('returns 404 for a short or oddly shaped slug: the route validates only its length', async () => {
        for (const slug of ['ab', 'Invalid_Slug!']) {
            const res = await app.request(`${base}/slug/${slug}`, { headers });

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        }
    });

    it('returns event organizer data when found', async () => {
        const SEED_SLUG = `seeded-${randomUUID().slice(0, 8)}`;
        await getDb().insert(eventOrganizers).values({
            name: 'Seeded Organizer',
            slug: SEED_SLUG
        });

        const res = await app.request(`${base}/slug/${SEED_SLUG}`, { headers });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.slug).toBe(SEED_SLUG);
    });
});
