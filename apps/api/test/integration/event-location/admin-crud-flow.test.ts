/**
 * Admin CRUD flow for event locations over HTTP, against the real database.
 *
 * Ported from `test/e2e/flows/event-location/scenario-1-complete-flow.test.ts`
 * (HOS-2804 / T-3.1), which called the removed `/api/v1/event-locations` path
 * and so never passed. It now exercises `/api/v1/admin/event-locations` with the
 * current contract: required `slug` and `destinationId`, an address made of
 * `placeName` / `street` / `number`, and the `{ items, pagination }` list envelope.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app.js';
import { E2EApiClient } from '../../e2e/helpers/api-client.js';
import { createTestDestination, createTestUser } from '../../e2e/setup/seed-helpers.js';
import { testDb } from '../../e2e/setup/test-database.js';
import { createMockActor } from '../../helpers/auth.js';
import { ADMIN_GATE_PERMISSIONS } from '../helpers/mock-actor.js';

// The mock-actor headers are only honoured when CI is unset.
delete process.env.CI;

const BASE = '/api/v1/admin/event-locations';

describe('Admin event location CRUD flow', () => {
    let apiClient: E2EApiClient;
    let destinationId: string;
    let counter = 0;

    const validData = () => {
        counter++;
        const suffix = `${Date.now()}-${counter}`;
        return {
            slug: `test-venue-${suffix}`,
            destinationId,
            placeName: `Test Venue ${suffix}`,
            street: 'Main Street',
            number: '123'
        };
    };

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        await testDb.clean();
        const app = initApp();
        const user = await createTestUser();
        destinationId = (await createTestDestination()).id;
        const actor = createMockActor(
            RoleEnum.ADMIN,
            [
                ...ADMIN_GATE_PERMISSIONS,
                PermissionEnum.EVENT_LOCATION_CREATE,
                PermissionEnum.EVENT_LOCATION_UPDATE,
                PermissionEnum.EVENT_LOCATION_DELETE,
                PermissionEnum.EVENT_LOCATION_VIEW
            ],
            user.id
        );
        apiClient = new E2EApiClient(app, actor);
    });

    afterAll(async () => {
        await testDb.clean();
        await testDb.teardown();
    });

    const create = async (overrides: Record<string, unknown> = {}) => {
        const response = await apiClient.post(BASE, { ...validData(), ...overrides });
        return apiClient.expectSuccess(response, 201);
    };

    it('creates a location with the minimal required fields', async () => {
        const data = validData();
        const response = await apiClient.post(BASE, {
            slug: data.slug,
            destinationId: data.destinationId
        });
        const location = await apiClient.expectSuccess(response, 201);

        expect(location.id).toBeTruthy();
        expect(location.slug).toBe(data.slug);
        expect(location.destinationId).toBe(destinationId);
    });

    it('creates a location with address and coordinates', async () => {
        const data = validData();
        const location = await create({
            ...data,
            coordinates: { lat: '-32.48', long: '-58.23' }
        });

        expect(location.placeName).toBe(data.placeName);
        expect(location.street).toBe('Main Street');
        expect(location.number).toBe('123');
        expect(location.coordinates?.lat).toBe('-32.48');
    });

    it('gets a location by id', async () => {
        const created = await create({ placeName: 'Get Test Venue' });

        const result = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));

        expect(result.id).toBe(created.id);
        expect(result.placeName).toBe('Get Test Venue');
    });

    it('lists locations with pagination', async () => {
        for (let i = 0; i < 3; i++) await create();

        const { items, pagination } = await apiClient.expectSuccess(
            await apiClient.get(BASE, { page: 1, pageSize: 2 })
        );

        expect(items).toHaveLength(2);
        expect(pagination.page).toBe(1);
        expect(pagination.pageSize).toBe(2);
        expect(pagination.total).toBeGreaterThanOrEqual(3);
    });

    it('updates a location', async () => {
        const created = await create();

        const updated = await apiClient.expectSuccess(
            await apiClient.put(`${BASE}/${created.id}`, {
                slug: created.slug,
                destinationId,
                placeName: 'Updated Venue Name',
                street: 'Updated Street',
                number: '456'
            })
        );

        expect(updated.id).toBe(created.id);
        expect(updated.placeName).toBe('Updated Venue Name');
        expect(updated.number).toBe('456');
    });

    it('soft deletes a location, which the admin read then reports as deleted', async () => {
        const created = await create();

        const deleteResponse = await apiClient.delete(`${BASE}/${created.id}`);
        expect(deleteResponse.status).toBe(200);

        const read = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));
        expect(read.deletedAt).toBeTruthy();
    });

    it('rejects a missing destination id', async () => {
        const { destinationId: _omitted, ...withoutDestination } = validData();
        const response = await apiClient.post(BASE, withoutDestination);
        expect(response.status).toBe(400);
    });

    it('rejects a malformed slug', async () => {
        const response = await apiClient.post(BASE, { ...validData(), slug: 'Not A Slug!' });
        expect(response.status).toBe(400);
    });

    it('rejects a place name that is too short', async () => {
        const response = await apiClient.post(BASE, { ...validData(), placeName: 'A' });
        expect(response.status).toBe(400);
    });

    it('answers 404 for a non-existent location', async () => {
        const response = await apiClient.get(`${BASE}/00000000-0000-4000-8000-000000000000`);
        expect(response.status).toBe(404);
    });
});
