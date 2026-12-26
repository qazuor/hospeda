import { InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const MODERATOR = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const ASSET = '44444444-4444-4444-8444-444444444444';

const ADMIN_ACCESS = PermissionEnum.ACCESS_PANEL_ADMIN;
let permissions: string[] = [ADMIN_ACCESS, PermissionEnum.LISTING_MODERATE];
let row: Record<string, unknown> | null = null;
let conflictState: string | null = null;
const recordModeration = vi.fn();
const revalidate = vi.fn();

vi.mock('../../../../src/services/media', () => ({
    getMediaProvider: () => new InMemoryImageProvider()
}));
vi.mock('../../../../src/utils/accommodation-video/revalidate-listing', () => ({
    revalidateAccommodationListing: revalidate
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accommodationVideoAssetModel: {
        recordModeration: (input: unknown) => {
            recordModeration(input);
            if (conflictState) return { kind: 'conflict', currentState: conflictState };
            return row ? { kind: 'updated', row } : { kind: 'missing' };
        },
        listPendingReview: async () => ({
            total: row ? 1 : 0,
            rows: row
                ? [
                      {
                          asset: row,
                          listing: { id: row.accommodationId, name: 'Listing', slug: 'listing' },
                          owner: { id: row.accommodationId, displayName: 'Owner' }
                      }
                  ]
                : []
        })
    }
}));

const { adminModerateAccommodationVideoRoute, adminListPendingAccommodationVideosRoute } =
    await import('../../../../src/routes/accommodation/admin/videoModeration.js');
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');

function app() {
    const instance = new Hono<AppBindings>();
    instance.onError(createErrorHandler());
    instance.use((ctx, next) => {
        ctx.set('actor', { id: MODERATOR, roles: [], permissions } as never);
        return next();
    });
    instance.route('/', adminListPendingAccommodationVideosRoute);
    instance.route('/', adminModerateAccommodationVideoRoute);
    return instance;
}

const baseRow = () => ({
    id: ASSET,
    accommodationId: LISTING,
    providerPublicId: 'hospeda/x/video/t1',
    processingState: 'READY',
    moderationState: 'APPROVED',
    bytes: 100,
    durationMs: 20_000,
    width: 1280,
    height: 720,
    rejectionReason: null,
    createdAt: new Date(0)
});

const patch = (body: unknown) =>
    app().request(`/${LISTING}/videos/${ASSET}/moderation`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

beforeEach(() => {
    permissions = [ADMIN_ACCESS, PermissionEnum.LISTING_MODERATE];
    row = baseRow();
    conflictState = null;
    recordModeration.mockClear();
    revalidate.mockClear();
});

describe('admin video moderation (HOS-2033)', () => {
    it('approves, records the reviewer and revalidates the listing', async () => {
        const res = await patch({ decision: 'APPROVED' });
        expect(res.status, await res.clone().text()).toBe(200);
        expect(recordModeration).toHaveBeenCalledWith(
            expect.objectContaining({
                id: ASSET,
                accommodationId: LISTING,
                decision: 'APPROVED',
                reviewerId: MODERATOR
            })
        );
        expect(revalidate).toHaveBeenCalledWith({ accommodationId: LISTING });
    });

    it('refuses a rejection without a reason (400) before touching the store', async () => {
        const res = await patch({ decision: 'REJECTED' });
        expect(res.status).toBe(400);
        expect(recordModeration).not.toHaveBeenCalled();
    });

    it('answers 403 to an actor without LISTING_MODERATE', async () => {
        permissions = [ADMIN_ACCESS];
        const res = await patch({ decision: 'APPROVED' });
        expect(res.status).toBe(403);
        expect(recordModeration).not.toHaveBeenCalled();
    });

    it('answers 404 when the asset was deleted in the meantime (delete wins the race)', async () => {
        row = null;
        const res = await patch({ decision: 'APPROVED' });
        expect(res.status).toBe(404);
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('answers 409 with the current state and revalidates nothing (HOS-4143)', async () => {
        conflictState = 'REJECTED';
        const res = await patch({ decision: 'APPROVED', expectedState: 'PENDING' });
        expect(res.status).toBe(409);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect((await res.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'MODERATION_ALREADY_RESOLVED',
            details: { currentState: 'REJECTED' }
        });
        expect(recordModeration).toHaveBeenCalledWith(
            expect.objectContaining({ expectedState: 'PENDING' })
        );
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('lists the pending queue with private previews for a moderator only', async () => {
        row = { ...baseRow(), moderationState: 'PENDING' };
        const ok = await app().request('/videos/review');
        expect(ok.status, await ok.clone().text()).toBe(200);
        const { data } = await ok.json();
        expect(data.items[0]).toMatchObject({
            accommodationId: LISTING,
            moderationState: 'PENDING'
        });
        expect(data.items[0].previewUrl).toContain('/video/authenticated/');

        permissions = [ADMIN_ACCESS];
        expect((await app().request('/videos/review')).status).toBe(403);
    });
});
