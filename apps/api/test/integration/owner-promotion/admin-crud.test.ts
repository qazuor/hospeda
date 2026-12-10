/**
 * Integration tests for admin owner-promotion CRUD routes.
 *
 * Covers:
 * - GET  /api/v1/admin/owner-promotions         — list
 * - GET  /api/v1/admin/owner-promotions/:id     — get by ID
 * - POST /api/v1/admin/owner-promotions         — create
 * - PUT  /api/v1/admin/owner-promotions/:id     — full update
 * - PATCH /api/v1/admin/owner-promotions/:id    — partial update
 * - DELETE /api/v1/admin/owner-promotions/:id   — soft delete
 * - POST /api/v1/admin/owner-promotions/:id/restore  — restore
 * - DELETE /api/v1/admin/owner-promotions/:id/hard   — hard delete
 *
 * All routes require admin authentication.
 * A request without an actor must answer 401; input validation (400) is checked
 * with a mock admin actor that holds the route permissions, because auth and the
 * permission check run before it.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';

const base = '/api/v1/admin/owner-promotions';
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
        PermissionEnum.OWNER_PROMOTION_VIEW,
        PermissionEnum.OWNER_PROMOTION_CREATE,
        PermissionEnum.OWNER_PROMOTION_UPDATE,
        PermissionEnum.OWNER_PROMOTION_DELETE,
        PermissionEnum.OWNER_PROMOTION_RESTORE,
        PermissionEnum.OWNER_PROMOTION_HARD_DELETE
    ]
};

const adminHeaders = {
    'user-agent': 'vitest',
    'x-mock-actor-id': adminActor.id,
    'x-mock-actor-role': adminActor.roles.join(','),
    'x-mock-actor-permissions': JSON.stringify(adminActor.permissions)
};

const adminJsonHeaders = { ...adminHeaders, 'content-type': 'application/json' };

/** Minimum valid payload for creating an owner promotion */
const validCreatePayload = {
    ownerId: '00000000-0000-0000-0000-000000000099',
    title: 'Test Promotion',
    discountType: 'percentage',
    discountValue: 10,
    validFrom: new Date(Date.now() + 1000 * 60).toISOString()
};

describe('GET /api/v1/admin/owner-promotions (list)', () => {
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

describe('GET /api/v1/admin/owner-promotions/:id', () => {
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

describe('POST /api/v1/admin/owner-promotions (create)', () => {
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
        expect(res.status).toBe(400);
    });
});

describe('PUT /api/v1/admin/owner-promotions/:id (update)', () => {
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

describe('PATCH /api/v1/admin/owner-promotions/:id (partial update)', () => {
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
            body: JSON.stringify({ title: 'Updated Title' })
        });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 400 for invalid UUID format', async () => {
        // Arrange / Act
        const res = await app.request(`${base}/${invalidUuid}`, {
            method: 'PATCH',
            headers: adminJsonHeaders,
            body: JSON.stringify({ title: 'Updated Title' })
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

describe('DELETE /api/v1/admin/owner-promotions/:id (soft delete)', () => {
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

describe('POST /api/v1/admin/owner-promotions/:id/restore', () => {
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

describe('DELETE /api/v1/admin/owner-promotions/:id/hard (hard delete)', () => {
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
