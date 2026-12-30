/**
 * Admin review of hosted experience videos (HOS-3066), the same decisions
 * `accommodation/admin/videoModeration.ts` records for accommodation (HOS-2033).
 *
 * - `GET   /videos/review`                         pending queue (private previews)
 * - `PATCH /{id}/videos/{assetId}/moderation`      approve, reject or withdraw approval
 *
 * Requires `LISTING_MODERATE`. A decision on a video that is not live on that listing answers
 * 404. Every decision revalidates the listing.
 */
import {
    ListingVideoAssetIdSchema,
    ListingVideoModerationBodySchema,
    ListingVideoReviewItemSchema,
    ListingVideoReviewListSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { createAdminRoute } from '../../../utils/route-factory';
import {
    handleListPendingListingVideos,
    handleModerateListingVideo
} from '../../listing-video/listing-video-moderation';
import { VIDEO_MODERATION_AUDIT } from '../../listing-video/video-audit-fields';

/** GET /api/v1/admin/experiences/videos/review */
export const adminListPendingExperienceVideosRoute = createAdminRoute({
    method: 'get',
    path: '/videos/review',
    summary: 'List experience videos awaiting review',
    description: 'Ready, not deleted videos still PENDING, oldest first. Previews are private.',
    tags: ['Experiences', 'Media', 'Admin'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestQuery: {
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20)
    },
    responseSchema: ListingVideoReviewListSchema,
    handler: async (ctx: Context, _params: Record<string, unknown>, _body, query) =>
        handleListPendingListingVideos({
            ctx,
            vertical: VerticalEnum.EXPERIENCE,
            query: query as Record<string, unknown> | undefined
        })
});

/** PATCH /api/v1/admin/experiences/{id}/videos/{assetId}/moderation */
export const adminModerateExperienceVideoRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}/videos/{assetId}/moderation',
    summary: 'Approve or reject a hosted experience video',
    description:
        'Records the review decision. Only an APPROVED, READY video is ever public. A rejection ' +
        'needs a reason.',
    tags: ['Experiences', 'Media', 'Admin'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
        assetId: ListingVideoAssetIdSchema
    },
    requestBody: ListingVideoModerationBodySchema,
    audit: VIDEO_MODERATION_AUDIT,
    responseSchema: ListingVideoReviewItemSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleModerateListingVideo({
            ctx,
            vertical: VerticalEnum.EXPERIENCE,
            listingId: params.id as string,
            assetId: params.assetId as string,
            body
        })
});
