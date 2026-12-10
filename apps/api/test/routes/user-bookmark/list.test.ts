/**
 * Tests for GET /api/v1/protected/user-bookmarks (list user bookmarks)
 *
 * Verifies auth (401), query validation (400), pagination hand-off and the response shape.
 * The service is replaced with a hoisted mock, so no database is needed.
 * The `uncollected` param has its own file (`list-uncollected.test.ts`).
 */
import { EntityTypeEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    BOOKMARK_ID,
    makeBookmark,
    serviceError,
    UA_HEADERS,
    userHeaders
} from './bookmark-route-fixtures.js';

const { mockBookmarkService } = vi.hoisted(() => ({
    mockBookmarkService: { listBookmarksByUser: vi.fn() }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    UserBookmarkService: vi.fn().mockImplementation(function () {
        return mockBookmarkService;
    })
}));

describe('GET /api/v1/protected/user-bookmarks (list user bookmarks)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/user-bookmarks';

    const get = (query: string, headers: Record<string, string> = userHeaders()) =>
        app.request(`${base}${query}`, { method: 'GET', headers });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockBookmarkService.listBookmarksByUser.mockResolvedValue({
            data: { bookmarks: [makeBookmark()], total: 1 }
        });
    });

    it('answers 200 with the bookmarks and total, scoped to the actor with default pagination', async () => {
        const res = await get('');

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data.total).toBe(1);
        expect(body.data.bookmarks).toHaveLength(1);
        expect(body.data.bookmarks[0]).toMatchObject({
            id: BOOKMARK_ID,
            userId: ACTOR_ID,
            entityType: 'ACCOMMODATION'
        });
        expect(mockBookmarkService.listBookmarksByUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID, page: 1, pageSize: 10 }
        );
    });

    it('answers 401 UNAUTHORIZED without authentication', async () => {
        const res = await get('', UA_HEADERS);

        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('UNAUTHORIZED');
        expect(mockBookmarkService.listBookmarksByUser).not.toHaveBeenCalled();
    });

    it('forwards page and pageSize to the service', async () => {
        const res = await get('?page=3&pageSize=25');

        expect(res.status).toBe(200);
        expect(mockBookmarkService.listBookmarksByUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID, page: 3, pageSize: 25 }
        );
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
        expect(mockBookmarkService.listBookmarksByUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID, page: 1, pageSize: 10, entityType }
        );
    });

    it('forwards entityType together with pagination', async () => {
        const res = await get('?entityType=EVENT&page=2&pageSize=20');

        expect(res.status).toBe(200);
        expect(mockBookmarkService.listBookmarksByUser).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID, page: 2, pageSize: 20, entityType: 'EVENT' }
        );
    });

    it.each([
        ['an invalid entityType', '?entityType=INVALID_TYPE'],
        ['page 0', '?page=0'],
        ['pageSize above 100', '?pageSize=101'],
        ['a non-numeric page', '?page=abc']
    ])('answers 400 VALIDATION_ERROR for %s', async (_label, query) => {
        const res = await get(query);

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(mockBookmarkService.listBookmarksByUser).not.toHaveBeenCalled();
    });

    it('answers 404 NOT_FOUND when the service reports it', async () => {
        mockBookmarkService.listBookmarksByUser.mockResolvedValue(serviceError('NOT_FOUND'));

        const res = await get('');

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });
});
