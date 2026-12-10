/**
 * Tests for DELETE /api/v1/protected/user-bookmarks/:id (delete user bookmark)
 *
 * Verifies auth (401), id validation (400), the service hand-off and the service-error
 * mapping. The service is replaced with a hoisted mock, so no database is needed.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    BOOKMARK_ID,
    MISSING_ID,
    serviceError,
    UA_HEADERS,
    userHeaders
} from './bookmark-route-fixtures.js';

const { mockBookmarkService } = vi.hoisted(() => ({
    mockBookmarkService: { softDelete: vi.fn() }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    UserBookmarkService: vi.fn().mockImplementation(function () {
        return mockBookmarkService;
    })
}));

describe('DELETE /api/v1/protected/user-bookmarks/:id (delete user bookmark)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/user-bookmarks';

    const del = (id: string, headers: Record<string, string>) =>
        app.request(`${base}/${id}`, { method: 'DELETE', headers });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers 200 with the deleted count and hands the id to the service', async () => {
        mockBookmarkService.softDelete.mockResolvedValue({ data: { count: 1 } });

        const res = await del(BOOKMARK_ID, userHeaders());

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data).toEqual({ count: 1 });
        expect(mockBookmarkService.softDelete).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            BOOKMARK_ID
        );
    });

    it('answers 401 UNAUTHORIZED without authentication', async () => {
        const res = await del(BOOKMARK_ID, UA_HEADERS);

        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('UNAUTHORIZED');
        expect(mockBookmarkService.softDelete).not.toHaveBeenCalled();
    });

    it.each([
        'not-a-valid-uuid',
        '123',
        '12345678-1234-1234-1234-123456789012'
    ])('answers 400 VALIDATION_ERROR for the malformed id %s', async (id) => {
        const res = await del(id, userHeaders());

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(mockBookmarkService.softDelete).not.toHaveBeenCalled();
    });

    it('answers 404 NOT_FOUND when the bookmark does not exist', async () => {
        mockBookmarkService.softDelete.mockResolvedValue(serviceError('NOT_FOUND'));

        const res = await del(MISSING_ID, userHeaders());

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('answers 403 FORBIDDEN when the service refuses the actor', async () => {
        mockBookmarkService.softDelete.mockResolvedValue(serviceError('FORBIDDEN'));

        const res = await del(BOOKMARK_ID, userHeaders());

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
    });
});
