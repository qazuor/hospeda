/**
 * Admin review of hosted accommodation videos (HOS-2033).
 *
 * - `GET   /videos/review`                         pending queue (private previews)
 * - `PATCH /{id}/videos/{assetId}/moderation`      approve, reject or withdraw approval
 *
 * Requires `LISTING_MODERATE`. A decision on an asset an owner just deleted is a no-op that
 * answers 404: the delete wins the race. With `expectedState`, a video somebody else already
 * resolved answers 409 (HOS-4143). Approval and rejection revalidate the listing.
 */
import { accommodationVideoAssetModel } from '@repo/db';
import { supportsVideoDelivery } from '@repo/media/server';
import {
    AccommodationIdSchema,
    AccommodationVideoAssetIdSchema,
    AccommodationVideoModerationBodySchema,
    AccommodationVideoReviewItemSchema,
    AccommodationVideoReviewListSchema,
    PermissionEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { setAuditChangedFields } from '../../../middlewares/admin-mutation-audit';
import {
    toOwnerView,
    type VideoProvider
} from '../../../services/accommodation-video/accommodation-video.service';
import { getMediaProvider } from '../../../services/media';
import { revalidateAccommodationListing } from '../../../utils/accommodation-video/revalidate-listing';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminRoute } from '../../../utils/route-factory';
import { videoModerationRefusalResponse } from '../../../utils/video-moderation-refusal';
import { VIDEO_MODERATION_AUDIT } from '../../listing-video/video-audit-fields';

const resolveProvider = (): VideoProvider | null => {
    const provider = getMediaProvider();
    return provider !== null && supportsVideoDelivery(provider) ? provider : null;
};

/** GET /api/v1/admin/accommodations/videos/review */
export const adminListPendingAccommodationVideosRoute = createAdminRoute({
    method: 'get',
    path: '/videos/review',
    summary: 'List accommodation videos awaiting review',
    description: 'Ready, not deleted videos still PENDING, oldest first. Previews are private.',
    tags: ['Accommodations', 'Media', 'Admin'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestQuery: {
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20)
    },
    responseSchema: AccommodationVideoReviewListSchema,
    handler: async (ctx: Context, _params: Record<string, unknown>, _body, query) => {
        ctx.header('Cache-Control', 'no-store');
        const page = Number((query as Record<string, unknown> | undefined)?.page ?? 1);
        const pageSize = Number((query as Record<string, unknown> | undefined)?.pageSize ?? 20);
        const { rows, total } = await accommodationVideoAssetModel.listPendingReview({
            limit: pageSize,
            offset: (page - 1) * pageSize
        });
        const provider = resolveProvider();
        return {
            items: rows.map(({ asset, listing, owner }) => ({
                ...toOwnerView({ row: asset, provider }),
                accommodationId: asset.accommodationId,
                listing,
                owner
            })),
            pagination: getPaginationResponse(total, { page, pageSize })
        };
    }
});

/** PATCH /api/v1/admin/accommodations/{id}/videos/{assetId}/moderation */
export const adminModerateAccommodationVideoRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}/videos/{assetId}/moderation',
    summary: 'Approve or reject a hosted accommodation video',
    description:
        'Records the review decision. Only an APPROVED, READY video is ever public. A rejection ' +
        'needs a reason.',
    tags: ['Accommodations', 'Media', 'Admin'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestParams: { id: AccommodationIdSchema, assetId: AccommodationVideoAssetIdSchema },
    requestBody: AccommodationVideoModerationBodySchema,
    audit: VIDEO_MODERATION_AUDIT,
    responseSchema: AccommodationVideoReviewItemSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        ctx.header('Cache-Control', 'no-store');
        const parsed = AccommodationVideoModerationBodySchema.parse(body);
        const accommodationId = params.id as string;
        const outcome = await accommodationVideoAssetModel.recordModeration({
            id: params.assetId as string,
            accommodationId,
            decision: parsed.decision,
            reviewerId: getActorFromContext(ctx).id,
            rejectionReason: parsed.rejectionReason ?? null,
            expectedState: parsed.expectedState
        });
        if (outcome.kind !== 'updated') {
            return videoModerationRefusalResponse({ ctx, refusal: outcome });
        }
        setAuditChangedFields(ctx, VIDEO_MODERATION_AUDIT.effectiveFields);
        await revalidateAccommodationListing({ accommodationId });
        return AccommodationVideoReviewItemSchema.parse({
            ...toOwnerView({ row: outcome.row, provider: resolveProvider() }),
            accommodationId
        });
    }
});
