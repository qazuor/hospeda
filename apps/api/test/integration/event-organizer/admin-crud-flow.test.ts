/**
 * Admin CRUD flow for event organizers over HTTP, against the real database.
 *
 * Ported from `test/e2e/flows/event-organizer/scenario-1-complete-flow.test.ts`
 * (HOS-2804 / T-3.1), which called the removed `/api/v1/event-organizers` path
 * and so never passed. It now exercises `/api/v1/admin/event-organizers` with the
 * current contract: required `slug`, nested `contactInfo` / `socialNetworks`,
 * and the `{ items, pagination }` list envelope.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app.js';
import { E2EApiClient } from '../../e2e/helpers/api-client.js';
import { createTestUser } from '../../e2e/setup/seed-helpers.js';
import { testDb } from '../../e2e/setup/test-database.js';
import { createMockActor } from '../../helpers/auth.js';
import { ADMIN_GATE_PERMISSIONS } from '../helpers/mock-actor.js';

// The mock-actor headers are only honoured when CI is unset.
delete process.env.CI;

const BASE = '/api/v1/admin/event-organizers';

describe('Admin event organizer CRUD flow', () => {
    let apiClient: E2EApiClient;
    let counter = 0;

    const validData = () => {
        counter++;
        const suffix = `${Date.now()}-${counter}`;
        return {
            name: `Test Organizer ${suffix}`,
            slug: `test-organizer-${suffix}`,
            description: 'A professional event organizer with years of experience in the industry'
        };
    };

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        await testDb.clean();
        const app = initApp();
        const user = await createTestUser();
        const actor = createMockActor(
            RoleEnum.ADMIN,
            [
                ...ADMIN_GATE_PERMISSIONS,
                PermissionEnum.EVENT_ORGANIZER_CREATE,
                PermissionEnum.EVENT_ORGANIZER_UPDATE,
                PermissionEnum.EVENT_ORGANIZER_DELETE,
                PermissionEnum.EVENT_ORGANIZER_VIEW,
                PermissionEnum.EVENT_ORGANIZER_MANAGE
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

    it('creates an organizer with the minimal required fields', async () => {
        const data = validData();
        const response = await apiClient.post(BASE, { name: data.name, slug: data.slug });
        const organizer = await apiClient.expectSuccess(response, 201);

        expect(organizer.id).toBeTruthy();
        expect(organizer.name).toBe(data.name);
        expect(organizer.slug).toBe(data.slug);
    });

    it('creates an organizer with logo, contact info and social networks', async () => {
        const organizer = await create({
            logo: 'https://example.com/logo.png',
            contactInfo: { workEmail: 'organizer@test.com' },
            socialNetworks: { instagram: 'https://instagram.com/test_organizer' }
        });

        expect(organizer.logo).toBe('https://example.com/logo.png');
        expect(organizer.contactInfo?.workEmail).toBe('organizer@test.com');
        expect(organizer.socialNetworks?.instagram).toBe('https://instagram.com/test_organizer');
    });

    it('gets an organizer by id', async () => {
        const created = await create({ name: 'Get Test Organizer' });

        const result = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));

        expect(result.id).toBe(created.id);
        expect(result.name).toBe('Get Test Organizer');
    });

    it('lists organizers with pagination', async () => {
        for (let i = 0; i < 3; i++) await create();

        const { items, pagination } = await apiClient.expectSuccess(
            await apiClient.get(BASE, { page: 1, pageSize: 2 })
        );

        expect(items).toHaveLength(2);
        expect(pagination.page).toBe(1);
        expect(pagination.pageSize).toBe(2);
        expect(pagination.total).toBeGreaterThanOrEqual(3);
    });

    it('finds an organizer through the search parameter', async () => {
        await create({ name: 'Zanzibar Festival Group' });
        await create({ name: 'Mountain Events Co' });

        const { items } = await apiClient.expectSuccess(
            await apiClient.get(BASE, { search: 'Zanzibar' })
        );

        expect(items.some((item: { name: string }) => item.name.includes('Zanzibar'))).toBe(true);
        expect(items.some((item: { name: string }) => item.name.includes('Mountain'))).toBe(false);
    });

    it('updates an organizer', async () => {
        const created = await create();

        const updated = await apiClient.expectSuccess(
            await apiClient.put(`${BASE}/${created.id}`, {
                name: 'Updated Organizer Name',
                slug: created.slug,
                description: 'An updated description for the organizer under test'
            })
        );

        expect(updated.id).toBe(created.id);
        expect(updated.name).toBe('Updated Organizer Name');
    });

    it('soft deletes an organizer, which the admin read then reports as deleted', async () => {
        const created = await create();

        const deleteResponse = await apiClient.delete(`${BASE}/${created.id}`);
        expect(deleteResponse.status).toBe(200);

        // The admin read still returns the row, now flagged as deleted.
        const read = await apiClient.expectSuccess(await apiClient.get(`${BASE}/${created.id}`));
        expect(read.deletedAt).toBeTruthy();
    });

    it('rejects a name that is too short', async () => {
        const response = await apiClient.post(BASE, { ...validData(), name: 'AB' });
        expect(response.status).toBe(400);
    });

    it('rejects a malformed slug', async () => {
        const response = await apiClient.post(BASE, { ...validData(), slug: 'Not A Slug!' });
        expect(response.status).toBe(400);
    });

    it('rejects an invalid logo URL', async () => {
        const response = await apiClient.post(BASE, { ...validData(), logo: 'not-a-url' });
        expect(response.status).toBe(400);
    });

    it('rejects an invalid contact email', async () => {
        const response = await apiClient.post(BASE, {
            ...validData(),
            contactInfo: { workEmail: 'not-an-email' }
        });
        expect(response.status).toBe(400);
    });

    it('answers 404 for a non-existent organizer', async () => {
        const response = await apiClient.get(`${BASE}/00000000-0000-4000-8000-000000000000`);
        expect(response.status).toBe(404);
    });
});
