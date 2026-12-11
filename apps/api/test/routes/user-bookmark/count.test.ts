/**
 * Tests for GET /api/v1/protected/user-bookmarks/count (count user bookmarks)
 *
 * Verifies auth (401), the entityType query validation (400), and the service hand-off.
 * The service is replaced with a hoisted mock, so no database is needed.
 */
import { EntityTypeEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { ACTOR_ID, serviceError, UA_HEADERS, userHeaders } from './bookmark-route-fixtures.js';

const { mockBookmarkService } = vi.hoisted(() => ({
    mockBookmarkService: { countBookmarksForUser: vi.fn() }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    UserBookmarkService: vi.fn().mockImplementation(function () {
        return mockBookmarkService;
    })
}));

describe('GET /api/v1/protected/user-bookmarks/count (count user bookmarks)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/user-bookmarks/count';

    const get = (query: string, headers: Record<string, string> = userHeaders()) =>
        app.request(`${base}${query}`, { method: 'GET', headers });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockBookmarkService.countBookmarksForUser.mockResolvedValue({ data: { count: 4 } });
    });

    it('answers 200 with the count and scopes the query to the actor', async () => {
        const res = await get('');

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data).toEqual({ count: 4 });
        expect(mockBookmarkService.countBookmarksForUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID }
        );
    });

    it('answers 401 UNAUTHORIZED without authentication', async () => {
        const res = await get('', UA_HEADERS);

        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('UNAUTHORIZED');
        expect(mockBookmarkService.countBookmarksForUser).not.toHaveBeenCalled();
    });

    // Regression test (BETA-xxx): entityType query validation used a stale
    // hand-written enum missing VENUE/EXPERIENCE, causing a spurious 400
    // for those tabs in the favorites UI. Iterate the full shared enum so this
    // can't silently go stale again if the enum grows further.
    it.each(
        Object.values(EntityTypeEnum)
    )('accepts entityType=%s (the full shared EntityTypeEnum) and forwards it', async (entityType) => {
        const res = await get(`?entityType=${entityType}`);

        expect(res.status).toBe(200);
        expect(mockBookmarkService.countBookmarksForUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID, entityType }
        );
    });

    it('answers 400 VALIDATION_ERROR on an invalid entityType value', async () => {
        const res = await get('?entityType=INVALID_TYPE');

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(mockBookmarkService.countBookmarksForUser).not.toHaveBeenCalled();
    });

    it('answers 404 NOT_FOUND when the service reports it', async () => {
        mockBookmarkService.countBookmarksForUser.mockResolvedValue(serviceError('NOT_FOUND'));

        const res = await get('');

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });
});
