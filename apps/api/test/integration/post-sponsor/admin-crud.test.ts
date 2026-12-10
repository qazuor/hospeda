/**
 * Integration tests for admin post-sponsor CRUD routes.
 *
 * Covers:
 * - GET  /api/v1/admin/post-sponsors         — list
 * - GET  /api/v1/admin/post-sponsors/:id     — get by ID
 * - POST /api/v1/admin/post-sponsors         — create
 * - PUT  /api/v1/admin/post-sponsors/:id     — full update
 * - PATCH /api/v1/admin/post-sponsors/:id    — partial update
 * - DELETE /api/v1/admin/post-sponsors/:id   — soft delete
 * - POST /api/v1/admin/post-sponsors/:id/restore  — restore
 * - DELETE /api/v1/admin/post-sponsors/:id/hard   — hard delete
 *
 * PostSponsor has no public tier — admin only.
 * A request without an actor must answer 401; input validation (400) is checked
 * with a mock admin actor that holds the route permissions, because auth and the
 * permission check run before it.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';

const base = '/api/v1/admin/post-sponsors';
const validUuid = '00000000-0000-0000-0000-000000000001';
const invalidUuid = 'not-a-uuid';

/**
 * Mock admin actor holding every permission the routes declare, so a request gets
 * past authentication (401) and the permission check (403) and reaches the input
 * validation step (400). It needs `HOSPEDA_ALLOW_MOCK_ACTOR`, set in each `beforeAll`.
 */
const adminActor = {
    id: '123e4567-e89b-42d3-a456-426614174099',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.POST_SPONSOR_VIEW,
        PermissionEnum.POST_SPONSOR_CREATE,
        PermissionEnum.POST_SPONSOR_UPDATE,
        PermissionEnum.POST_SPONSOR_DELETE,
        PermissionEnum.POST_SPONSOR_RESTORE,
        PermissionEnum.POST_SPONSOR_HARD_DELETE
    ]
};

const adminHeaders = {
    'user-agent': 'vitest',
    'x-mock-actor-id': adminActor.id,
    'x-mock-actor-role': adminActor.roles.join(','),
    'x-mock-actor-permissions': JSON.stringify(adminActor.permissions)
};

const adminJsonHeaders = { ...adminHeaders, 'content-type': 'application/json' };

/** Minimum valid payload for creating a post sponsor */
const validCreatePayload = {
    name: 'Test Sponsor Co.',
    type: 'POST_SPONSOR',
    description: 'A test sponsor used in integration tests to verify route behaviour.'
};

describe('GET /api/v1/admin/post-sponsors (list)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act — no auth headers
        const res = await app.request(base, { headers: { 'user-agent': 'vitest' } });

        // Assert
        expect(res.status).toBe(401);
    });
});

describe('GET /api/v1/admin/post-sponsors/:id', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}`, {
            headers: { 'user-agent': 'vitest' }
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for an invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}`, {
            headers: adminHeaders
        });
        expect(res.status).toBe(400);
    });
});

describe('POST /api/v1/admin/post-sponsors (create)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(base, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify(validCreatePayload)
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('rejects an invalid payload with 400', async () => {
        // Arrange / Act
        const res = await app.request(base, {
            method: 'POST',
            headers: adminJsonHeaders,
            body: JSON.stringify({ invalidField: 'value' })
        });

        // Assert
        expect(res.status).toBe(400);
    });

    it('rejects payload with too-short name', async () => {
        // Arrange — name must be at least 3 chars per PostSponsorSchema
        const res = await app.request(base, {
            method: 'POST',
            headers: adminJsonHeaders,
            body: JSON.stringify({
                name: 'AB',
                type: 'POST_SPONSOR',
                description: 'Valid long enough description here'
            })
        });

        // Assert
        expect(res.status).toBe(400);
    });

    it('rejects payload with too-short description', async () => {
        // Arrange — description must be at least 10 chars per PostSponsorSchema
        const res = await app.request(base, {
            method: 'POST',
            headers: adminJsonHeaders,
            body: JSON.stringify({ name: 'Valid Name', type: 'POST_SPONSOR', description: 'Short' })
        });

        // Assert
        expect(res.status).toBe(400);
    });
});

describe('PUT /api/v1/admin/post-sponsors/:id (update)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify(validCreatePayload)
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}`, {
            method: 'PUT',
            headers: adminJsonHeaders,
            body: JSON.stringify(validCreatePayload)
        });

        // Assert
        expect(res.status).toBe(400);
    });
});

describe('PATCH /api/v1/admin/post-sponsors/:id (partial update)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ name: 'Updated Sponsor' })
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}`, {
            method: 'PATCH',
            headers: adminJsonHeaders,
            body: JSON.stringify({ name: 'Updated Sponsor' })
        });

        // Assert
        expect(res.status).toBe(400);
    });

    it('validates request body fields', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}`, {
            method: 'PATCH',
            headers: adminJsonHeaders,
            body: JSON.stringify({ invalidField: true })
        });

        // Assert
        expect(res.status).toBe(400);
    });
});

describe('DELETE /api/v1/admin/post-sponsors/:id (soft delete)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}`, {
            method: 'DELETE',
            headers: { 'user-agent': 'vitest' }
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}`, {
            method: 'DELETE',
            headers: adminHeaders
        });

        // Assert
        expect(res.status).toBe(400);
    });
});

describe('POST /api/v1/admin/post-sponsors/:id/restore', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}/restore`, {
            method: 'POST',
            headers: { 'user-agent': 'vitest' }
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}/restore`, {
            method: 'POST',
            headers: adminHeaders
        });

        // Assert
        expect(res.status).toBe(400);
    });
});

describe('DELETE /api/v1/admin/post-sponsors/:id/hard (hard delete)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    it('requires authentication', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${validUuid}/hard`, {
            method: 'DELETE',
            headers: { 'user-agent': 'vitest' }
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}/hard`, {
            method: 'DELETE',
            headers: adminHeaders
        });

        // Assert
        expect(res.status).toBe(400);
    });
});
