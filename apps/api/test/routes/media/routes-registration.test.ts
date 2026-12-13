/**
 * Smoke tests for media route registration (SPEC-078 / GAP-078-001).
 *
 * Verifies that the admin and protected media routers are mounted on the
 * API app at the correct paths. Without registration, requests would return
 * 404 instead of the expected 401 (auth required) or 503 (provider missing).
 *
 * @module test/routes/media/routes-registration
 */
import { PermissionEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { createAuthenticatedRequest, createMockAdminActor } from '../../helpers/auth';

// The 503 branch must not depend on whether the machine running the tests has
// Cloudinary credentials (CI does, a laptop may not): pin "no provider".
vi.mock('../../../src/services/media', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/services/media')>()),
    getMediaProvider: () => null
}));

describe('Media routes registration (smoke)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe('without authentication', () => {
        it('POST /api/v1/admin/media/upload answers 401 to a guest', async () => {
            const res = await app.request('/api/v1/admin/media/upload', {
                method: 'POST',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(401);
        });

        it('DELETE /api/v1/admin/media answers 401 to a guest', async () => {
            const res = await app.request('/api/v1/admin/media?publicId=test', {
                method: 'DELETE',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(401);
        });

        it('POST /api/v1/protected/media/upload answers 401 to a guest', async () => {
            const res = await app.request('/api/v1/protected/media/upload', {
                method: 'POST',
                headers: { 'user-agent': 'vitest', accept: 'application/json' }
            });
            expect(res.status).toBe(401);
        });
    });

    describe('with admin authentication (Cloudinary credentials absent in test env)', () => {
        const adminActor = createMockAdminActor({
            permissions: [
                ...createMockAdminActor().permissions,
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCESS_API_ADMIN,
                PermissionEnum.MEDIA_UPLOAD,
                PermissionEnum.MEDIA_DELETE
            ]
        });

        it('POST /api/v1/admin/media/upload answers 503 when no media provider is configured', async () => {
            const res = await app.request('/api/v1/admin/media/upload', {
                method: 'POST',
                ...createAuthenticatedRequest(adminActor, {
                    'content-type': 'multipart/form-data; boundary=----test'
                })
            });
            // Without Cloudinary credentials in the test env the handler answers 503.
            expect(res.status).toBe(503);
        });

        it('DELETE /api/v1/admin/media answers 503 when no media provider is configured', async () => {
            const res = await app.request('/api/v1/admin/media?publicId=hospeda/test/x', {
                method: 'DELETE',
                ...createAuthenticatedRequest(adminActor)
            });
            // Provider absent => 503.
            expect(res.status).toBe(503);
        });
    });
});
