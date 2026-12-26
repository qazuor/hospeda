/**
 * Round trip of an event location the way the admin panel does it (HOS-3875,
 * HOS-3876): create without a city, read the city from the destination, move the
 * pin, and sort the list by every column the panel lets the operator sort by.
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

describe('Admin event location round trip', () => {
    let apiClient: E2EApiClient;
    let destination: Awaited<ReturnType<typeof createTestDestination>>;
    let created: { readonly id: string };

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        await testDb.clean();
        const app = initApp();
        const user = await createTestUser();
        destination = await createTestDestination();
        const actor = createMockActor(
            RoleEnum.ADMIN,
            [
                ...ADMIN_GATE_PERMISSIONS,
                PermissionEnum.EVENT_LOCATION_CREATE,
                PermissionEnum.EVENT_LOCATION_UPDATE,
                PermissionEnum.EVENT_LOCATION_VIEW
            ],
            user.id
        );
        apiClient = new E2EApiClient(app, actor);
        created = await apiClient.expectSuccess(
            await apiClient.post(BASE, {
                slug: `teatro-${Date.now()}`,
                placeName: 'Teatro Municipal',
                destinationId: destination.id,
                coordinates: { lat: '-32.482500', long: '-58.237200' }
            }),
            201
        );
    });

    afterAll(async () => {
        await testDb.clean();
        await testDb.teardown();
    });

    it('shows the city of the destination in the detail and in the list', async () => {
        const detail = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));
        const { items } = await apiClient.expectSuccess(await apiClient.get(BASE));

        expect(detail.cityDestination?.name).toBe(destination.name);
        expect(
            items.find((item: { id: string }) => item.id === created.id)?.cityDestination?.name
        ).toBe(destination.name);
    });

    it('keeps the coordinates moved on the map', async () => {
        const coordinates = { lat: '-32.500000', long: '-58.250000' };

        await apiClient.expectSuccess(
            await apiClient.patch(`${BASE}/${created.id}`, { coordinates })
        );
        const detail = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));

        expect(detail.coordinates).toEqual(coordinates);
        expect(detail.cityDestination?.name).toBe(destination.name);
    });

    it('refuses a city, which belongs to the destination', async () => {
        const response = await apiClient.patch(`${BASE}/${created.id}`, { city: 'Colón' });

        expect(response.status).toBe(400);
    });

    // The sortable columns of `event-locations.columns.ts`.
    it.each(['placeName', 'lifecycleState', 'createdAt'])('sorts the list by %s', async (field) => {
        const response = await apiClient.get(BASE, { sort: `${field}:asc` });

        expect(response.status).toBe(200);
    });
});
