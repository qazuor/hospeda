/**
 * HOS-3066: admin review of the venue and experience own MP4.
 *
 * An upload is born PENDING and only an APPROVED, READY video is public, so this review is the
 * only path from an upload to the detail page. Per vertical:
 *   - the error contract: 403 without `LISTING_MODERATE` (before any lookup), 400 for a
 *     rejection without a reason, 404 for a video not live on that listing;
 *   - an approval records the moderator and revalidates the listing;
 *   - upload (READY + PENDING) → not public → approve → public, over one in-memory table
 *     shared by the moderation route and the public projection.
 */
import { InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const MODERATOR = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const OTHER_LISTING = '55555555-5555-4555-8555-555555555555';
const ASSET = '44444444-4444-4444-8444-444444444444';

const ADMIN_ACCESS = PermissionEnum.ACCESS_PANEL_ADMIN;

type Row = Record<string, unknown> & {
    id: string;
    listingId: string;
    createdAt: Date;
    processingState: string;
    moderationState: string;
    deletedAt: Date | null;
};

let permissions: string[] = [];
/** The one in-memory table both the moderation route and the public read see. */
let rows: Row[] = [];
const revalidate = vi.fn();

/** A fake of the listing video model's review and public-read operations. */
const fakeModel = {
    listPendingReview: async ({ limit, offset }: { limit: number; offset: number }) => {
        const pending = rows
            .filter(
                (r) =>
                    r.moderationState === 'PENDING' &&
                    r.processingState === 'READY' &&
                    r.deletedAt === null
            )
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return {
            total: pending.length,
            rows: pending.slice(offset, offset + limit).map((asset) => ({
                asset,
                listing: { id: asset.listingId, name: 'Listing', slug: 'listing' },
                owner: { id: OWNER, displayName: 'Owner' }
            }))
        };
    },
    recordModeration: async (input: {
        id: string;
        listingId: string;
        decision: string;
        reviewerId: string;
        rejectionReason: string | null;
        expectedState?: string;
    }) => {
        const row = rows.find(
            (r) =>
                r.id === input.id &&
                r.listingId === input.listingId &&
                r.processingState === 'READY' &&
                r.deletedAt === null
        );
        if (!row) return { kind: 'missing' };
        if (input.expectedState !== undefined && row.moderationState !== input.expectedState) {
            return { kind: 'conflict', currentState: row.moderationState };
        }
        row.moderationState = input.decision;
        row.reviewedById = input.reviewerId;
        row.rejectionReason = input.decision === 'REJECTED' ? input.rejectionReason : null;
        return { kind: 'updated', row };
    },
    findPublicCandidate: async (input: { listingId: string }) =>
        rows.find(
            (r) =>
                r.listingId === input.listingId &&
                r.processingState === 'READY' &&
                r.moderationState === 'APPROVED' &&
                r.deletedAt === null
        ) ?? null
};

vi.mock('../../../src/services/media', () => ({
    getMediaProvider: () => new InMemoryImageProvider()
}));
vi.mock('../../../src/utils/listing-publication/ports', () => ({
    getListingPublicationPorts: () => ({ afterCommit: { revalidate } })
}));
vi.mock('../../../src/utils/listing-access/listing-video-eligibility', () => ({
    canUploadListingVideo: async () => ({ eligible: true })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    venueVideoAssetModel: fakeModel,
    experienceVideoAssetModel: fakeModel
}));

const venueRoutes = await import('../../../src/routes/venue/admin/videoModeration.js');
const experienceRoutes = await import('../../../src/routes/experience/admin/videoModeration.js');
const { resolvePublicListingHostedVideo } = await import(
    '../../../src/utils/listing-video/public-hosted-video'
);
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const CASES = [
    {
        vertical: VerticalEnum.VENUE,
        list: venueRoutes.adminListPendingVenueVideosRoute,
        moderate: venueRoutes.adminModerateVenueVideoRoute
    },
    {
        vertical: VerticalEnum.EXPERIENCE,
        list: experienceRoutes.adminListPendingExperienceVideosRoute,
        moderate: experienceRoutes.adminModerateExperienceVideoRoute
    }
] as const;

/** The row an upload leaves behind: processed, waiting for review. */
const uploadedRow = (): Row => ({
    id: ASSET,
    listingId: LISTING,
    providerPublicId: 'hospeda/x/video/t1',
    processingState: 'READY',
    moderationState: 'PENDING',
    bytes: 100,
    durationMs: 20_000,
    width: 1280,
    height: 720,
    rejectionReason: null,
    deletedAt: null,
    createdAt: new Date(0)
});

beforeEach(() => {
    permissions = [ADMIN_ACCESS, PermissionEnum.LISTING_MODERATE];
    rows = [uploadedRow()];
    revalidate.mockClear();
});

describe.each(CASES)('admin $vertical video moderation (HOS-3066)', ({
    vertical,
    list,
    moderate
}) => {
    const app = () => {
        const instance = new Hono<AppBindings>();
        instance.onError(createErrorHandler());
        instance.use((ctx, next) => {
            ctx.set('actor', { id: MODERATOR, roles: [], permissions } as never);
            return next();
        });
        instance.route('/', list);
        instance.route('/', moderate);
        return instance;
    };
    const patch = (body: unknown, listingId = LISTING) =>
        app().request(`/${listingId}/videos/${ASSET}/moderation`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    const publicVideo = () =>
        resolvePublicListingHostedVideo({ vertical, listingId: LISTING, ownerId: OWNER });

    it('upload → approve → visible: only the moderator decision publishes the video', async () => {
        // Arrange: the uploaded video is processed and waiting for review.
        expect(await publicVideo()).toBeUndefined();

        // Act
        const res = await patch({ decision: 'APPROVED' });

        // Assert
        expect(res.status, await res.clone().text()).toBe(200);
        expect(rows[0]?.reviewedById).toBe(MODERATOR);
        expect(revalidate).toHaveBeenCalledWith({ vertical, listingIds: [LISTING] });
        expect((await publicVideo())?.id).toBe(ASSET);
    });

    it('a rejection with a reason keeps the video off the public page', async () => {
        const res = await patch({ decision: 'REJECTED', rejectionReason: 'Not this listing' });

        expect(res.status).toBe(200);
        expect(await publicVideo()).toBeUndefined();
    });

    it('answers 403 without LISTING_MODERATE and decides nothing', async () => {
        permissions = [ADMIN_ACCESS];

        expect((await patch({ decision: 'APPROVED' })).status).toBe(403);
        expect((await app().request('/videos/review')).status).toBe(403);
        expect(rows[0]?.moderationState).toBe('PENDING');
    });

    it('answers 400 to a rejection without a reason', async () => {
        expect((await patch({ decision: 'REJECTED' })).status).toBe(400);
        expect(rows[0]?.moderationState).toBe('PENDING');
    });

    it('answers 404 for a video that is not live on that listing', async () => {
        expect((await patch({ decision: 'APPROVED' }, OTHER_LISTING)).status).toBe(404);
        expect(rows[0]?.moderationState).toBe('PENDING');
        expect(revalidate).not.toHaveBeenCalled();

        rows = [];
        expect((await patch({ decision: 'APPROVED' })).status).toBe(404);
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('answers 409 with the current state when somebody else resolved it, and revalidates nothing', async () => {
        await patch({ decision: 'REJECTED', rejectionReason: 'Blurry' });
        revalidate.mockClear();

        const res = await patch({ decision: 'APPROVED', expectedState: 'PENDING' });

        expect(res.status).toBe(409);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect((await res.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'MODERATION_ALREADY_RESOLVED',
            details: { currentState: 'REJECTED' }
        });
        expect(rows[0]).toMatchObject({ moderationState: 'REJECTED', rejectionReason: 'Blurry' });
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('answers 400 to an unknown expected state', async () => {
        expect((await patch({ decision: 'APPROVED', expectedState: 'NOPE' })).status).toBe(400);
        expect(rows[0]?.moderationState).toBe('PENDING');
    });

    it('lists the pending queue with the listing id and a private preview', async () => {
        const res = await app().request('/videos/review');

        expect(res.status, await res.clone().text()).toBe(200);
        const { data } = await res.json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0]).toMatchObject({ listingId: LISTING, moderationState: 'PENDING' });
        expect(data.items[0].previewUrl).toContain('/video/authenticated/');
    });

    it('preserves total and oldest-first order across pages', async () => {
        const oldestId = crypto.randomUUID();
        rows.push({ ...rows[0]!, id: oldestId, createdAt: new Date(-1000) });
        for (const [page, id] of [
            [1, oldestId],
            [2, ASSET]
        ] as const) {
            const response = await app().request(`/videos/review?page=${page}&pageSize=1`);
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
                data: {
                    items: [
                        {
                            id,
                            listing: { id: LISTING, name: 'Listing' },
                            owner: { id: OWNER, displayName: 'Owner' }
                        }
                    ],
                    pagination: { page, pageSize: 1, total: 2, totalPages: 2 }
                }
            });
        }
    });
});
