import { randomUUID } from 'node:crypto';
import { eventLocations, getDb } from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { seedPublicDestinations } from '../helpers/seed-public-destinations';

describe('GET /event-locations/:id', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/public/event-locations';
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

    it('returns 404 for a well-formed UUID that matches nothing', async () => {
        const res = await app.request(`${base}/${randomUUID()}`, { headers });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
    });

    it('returns 400 for invalid UUID format', async () => {
        const res = await app.request(`${base}/not-a-uuid`, { headers });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
    });

    it('returns event location data when found', async () => {
        const SEED_SLUG = `seeded-${randomUUID().slice(0, 8)}`;
        const { destinations } = await seedPublicDestinations({ count: 1 });
        const destinationId = destinations[0]?.id as string;
        const [row] = await getDb()
            .insert(eventLocations)
            .values({
                slug: SEED_SLUG,
                destinationId: destinationId
            })
            .returning({ id: eventLocations.id });

        const res = await app.request(`${base}/${row?.id}`, { headers });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.id).toBe(row?.id);
        expect(body.data.slug).toBe(SEED_SLUG);
    });
});
