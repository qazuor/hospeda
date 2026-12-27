/**
 * HOS-4146: `GET /api/v1/admin/listing-photos/review` through the real app.
 *
 * The query is replaced: what it leaves out, its order and its total are proven
 * against PostgreSQL in
 * `packages/db/test/integration/listing-photo-moderation.model.integration.test.ts`.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { listPendingListingPhotos } = vi.hoisted(() => ({ listPendingListingPhotos: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    listPendingListingPhotos
}));

const ROUTE = '/api/v1/admin/listing-photos/review';
const ID = {
    photo: '11111111-1111-4111-8111-111111111111',
    uploader: '22222222-2222-4222-8222-222222222222',
    listing: '33333333-3333-4333-8333-333333333333',
    owner: '44444444-4444-4444-8444-444444444444',
    oldPhoto: '55555555-5555-4555-8555-555555555555',
    moderator: '66666666-6666-4666-8666-666666666666'
};

const PHOTO = {
    id: ID.photo,
    vertical: 'venue',
    url: 'https://res.cloudinary.com/hospeda/a.jpg',
    caption: null,
    alt: 'Front door',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    uploadedBy: { id: ID.uploader, displayName: 'Uploader' },
    listing: { id: ID.listing, name: 'Parrilla', slug: 'parrilla' },
    owner: { id: ID.owner, displayName: 'Owner' }
};
const OLD_PHOTO = {
    ...PHOTO,
    id: ID.oldPhoto,
    vertical: 'accommodation',
    uploadedBy: null,
    owner: { id: ID.owner, displayName: null }
};

function headers(permissions: PermissionEnum[]): Record<string, string> {
    return {
        'user-agent': 'vitest',
        'content-type': 'application/json',
        accept: 'application/json',
        'x-mock-actor-id': ID.moderator,
        'x-mock-actor-role': RoleEnum.ADMIN,
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            ...permissions
        ])
    };
}

describe('GET /admin/listing-photos/review (HOS-4146)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });
    beforeEach(() => {
        listPendingListingPhotos.mockReset().mockResolvedValue({
            items: [PHOTO, OLD_PHOTO],
            total: 41
        });
    });

    const get = (query = '', permissions = [PermissionEnum.LISTING_MODERATE]) =>
        app.request(`${ROUTE}${query}`, { headers: headers(permissions) });

    it('answers the queue in the order of the query, with its total, and is never cached', async () => {
        const res = await get('?page=2');

        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const { data } = (await res.json()) as { data: { items: unknown[]; pagination: unknown } };
        expect(data.items).toEqual([
            { ...PHOTO, createdAt: '2026-12-01T10:00:00.000Z' },
            { ...OLD_PHOTO, createdAt: '2026-12-01T10:00:00.000Z' }
        ]);
        expect(data.pagination).toEqual({
            page: 2,
            pageSize: 20,
            total: 41,
            totalPages: 3,
            hasNextPage: true,
            hasPreviousPage: true
        });
        expect(listPendingListingPhotos).toHaveBeenCalledWith({
            verticals: ['accommodation', 'venue', 'experience'],
            page: 2,
            pageSize: 20
        });
    });

    it('narrows the query to the requested kind', async () => {
        expect((await get('?vertical=experience&pageSize=50')).status).toBe(200);
        expect(listPendingListingPhotos).toHaveBeenCalledWith({
            verticals: ['experience'],
            page: 1,
            pageSize: 50
        });
    });

    it('answers 401 without a session', async () => {
        const res = await app.request(ROUTE, { headers: { 'user-agent': 'vitest' } });

        expect(res.status).toBe(401);
        expect(listPendingListingPhotos).not.toHaveBeenCalled();
    });

    it('answers 403 without the listing moderation permission, before reading the query', async () => {
        const res = await get('?vertical=partner', [PermissionEnum.VENUE_EDIT_ALL]);

        expect(res.status).toBe(403);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
        expect(listPendingListingPhotos).not.toHaveBeenCalled();
    });

    it.each([
        '?vertical=partner',
        '?pageSize=51',
        '?page=0'
    ])('answers 400 for %s', async (query) => {
        const res = await get(query);

        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
            'VALIDATION_ERROR'
        );
    });
});
