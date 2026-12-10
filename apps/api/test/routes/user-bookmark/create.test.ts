/**
 * Tests for POST /api/v1/protected/user-bookmarks (toggle user bookmark)
 *
 * Verifies auth (401), body validation (400), the entitlement gate (403), the toggle-on and
 * toggle-off branches and the service-error mapping. The service is replaced with a hoisted
 * mock and the effective set with a stub, so no database is needed. The cap regression
 * (BETA-42) lives in `toggleAtCap.test.ts`.
 */
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    BOOKMARK_ID,
    ENTITY_ID,
    makeBookmark,
    serviceError,
    UA_HEADERS,
    userHeaders
} from './bookmark-route-fixtures.js';

const { mockBookmarkService, effectiveSet } = vi.hoisted(() => ({
    mockBookmarkService: {
        findExistingBookmark: vi.fn(),
        softDelete: vi.fn(),
        createRecordingFavoriteActivity: vi.fn(),
        countBookmarksForUser: vi.fn()
    },
    effectiveSet: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    UserBookmarkService: vi.fn().mockImplementation(function () {
        return mockBookmarkService;
    })
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet })
}));

/** Effective set of a tourist, with the entitlement and the cap as parameters. */
const touristSet =
    ({
        saveFavorites = true,
        maxFavorites = 10
    }: {
        readonly saveFavorites?: boolean;
        readonly maxFavorites?: number;
    } = {}) =>
    async ({ userId, vertical }: { userId: string; vertical: never }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: [
                ...(saveFavorites
                    ? [{ key: 'save_favorites', value: 1, strategy: 'MAX' as const }]
                    : []),
                { key: 'max_favorites', value: maxFavorites, strategy: 'MAX' as const }
            ]
        });

describe('POST /api/v1/protected/user-bookmarks (toggle user bookmark)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/user-bookmarks';
    const validBody = { entityId: ENTITY_ID, entityType: 'ACCOMMODATION' };

    const toggle = (body: unknown, headers: Record<string, string> = userHeaders({ json: true })) =>
        app.request(base, { method: 'POST', headers, body: JSON.stringify(body) });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        effectiveSet.mockImplementation(touristSet());
        mockBookmarkService.findExistingBookmark.mockResolvedValue({ data: null });
        mockBookmarkService.countBookmarksForUser.mockResolvedValue({ data: { count: 0 } });
        mockBookmarkService.createRecordingFavoriteActivity.mockResolvedValue({
            data: makeBookmark({ entityType: 'DESTINATION' })
        });
        mockBookmarkService.softDelete.mockResolvedValue({ data: { count: 1 } });
    });

    describe('Authentication', () => {
        it('answers 401 UNAUTHORIZED without authentication', async () => {
            const res = await toggle(validBody, {
                ...UA_HEADERS,
                'content-type': 'application/json'
            });

            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('UNAUTHORIZED');
            expect(mockBookmarkService.createRecordingFavoriteActivity).not.toHaveBeenCalled();
        });
    });

    describe('Validation errors (400)', () => {
        it.each([
            ['a missing entityId', { entityType: 'ACCOMMODATION' }],
            ['a missing entityType', { entityId: ENTITY_ID }],
            [
                'an invalid entityType value',
                { entityId: ENTITY_ID, entityType: 'INVALID_ENTITY_TYPE' }
            ],
            [
                'an entityId that is not a UUID',
                { entityId: 'not-a-uuid', entityType: 'ACCOMMODATION' }
            ],
            ['an empty body', {}]
        ])('answers 400 VALIDATION_ERROR for %s', async (_label, body) => {
            const res = await toggle(body);

            expect(res.status).toBe(400);
            const json = await res.json();
            expect(json.success).toBe(false);
            expect(json.error.code).toBe('VALIDATION_ERROR');
            expect(mockBookmarkService.findExistingBookmark).not.toHaveBeenCalled();
            expect(mockBookmarkService.createRecordingFavoriteActivity).not.toHaveBeenCalled();
        });
    });

    describe('Entitlement gate (403)', () => {
        it('answers 403 when the plan lacks save_favorites, before touching the service', async () => {
            effectiveSet.mockImplementation(touristSet({ saveFavorites: false }));

            const res = await toggle(validBody);

            expect(res.status).toBe(403);
            expect((await res.json()).success).toBe(false);
            expect(mockBookmarkService.findExistingBookmark).not.toHaveBeenCalled();
            expect(mockBookmarkService.createRecordingFavoriteActivity).not.toHaveBeenCalled();
        });
    });

    describe('Toggle', () => {
        it('creates the bookmark when none exists and answers 201 { toggled: true }', async () => {
            const res = await toggle({ entityId: ENTITY_ID, entityType: 'DESTINATION' });

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data.toggled).toBe(true);
            expect(body.data.bookmark).toMatchObject({
                id: BOOKMARK_ID,
                entityId: ENTITY_ID,
                entityType: 'DESTINATION'
            });
            expect(mockBookmarkService.findExistingBookmark).toHaveBeenCalledWith(
                expect.objectContaining({ id: ACTOR_ID }),
                { userId: ACTOR_ID, entityId: ENTITY_ID, entityType: 'DESTINATION' }
            );
            expect(mockBookmarkService.createRecordingFavoriteActivity).toHaveBeenCalledWith(
                expect.objectContaining({ id: ACTOR_ID }),
                { entityId: ENTITY_ID, entityType: 'DESTINATION', userId: ACTOR_ID },
                expect.stringMatching(/^[0-9a-f]{64}$/)
            );
            expect(mockBookmarkService.softDelete).not.toHaveBeenCalled();
        });

        it('removes the bookmark when it already exists and answers 201 { toggled: false }', async () => {
            mockBookmarkService.findExistingBookmark.mockResolvedValue({ data: makeBookmark() });

            const res = await toggle(validBody);

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.data).toEqual({ toggled: false, bookmark: null });
            expect(mockBookmarkService.softDelete).toHaveBeenCalledWith(
                expect.objectContaining({ id: ACTOR_ID }),
                BOOKMARK_ID
            );
            expect(mockBookmarkService.createRecordingFavoriteActivity).not.toHaveBeenCalled();
        });
    });

    describe('Service errors', () => {
        it('answers 503 SERVICE_UNAVAILABLE when the usage count cannot be read', async () => {
            mockBookmarkService.countBookmarksForUser.mockResolvedValue(
                serviceError('INTERNAL_ERROR')
            );

            const res = await toggle(validBody);

            expect(res.status).toBe(503);
            expect((await res.json()).error.code).toBe('SERVICE_UNAVAILABLE');
            expect(mockBookmarkService.createRecordingFavoriteActivity).not.toHaveBeenCalled();
        });

        it('maps a service refusal on create to its status', async () => {
            mockBookmarkService.createRecordingFavoriteActivity.mockResolvedValue(
                serviceError('NOT_FOUND')
            );

            const res = await toggle(validBody);

            expect(res.status).toBe(404);
            expect((await res.json()).error.code).toBe('NOT_FOUND');
        });

        it('maps a service refusal on the toggle-off delete to its status', async () => {
            mockBookmarkService.findExistingBookmark.mockResolvedValue({ data: makeBookmark() });
            mockBookmarkService.softDelete.mockResolvedValue(serviceError('FORBIDDEN'));

            const res = await toggle(validBody);

            expect(res.status).toBe(403);
            expect((await res.json()).error.code).toBe('FORBIDDEN');
        });
    });
});
