/**
 * Admin review of the hosted video of venue and experience listings (HOS-3066), the same
 * decisions `accommodation/admin/videoModeration.ts` records for accommodation (HOS-2033).
 *
 * An uploaded video is born `PENDING` and only an `APPROVED`, `READY` one is ever public, so
 * this review is the only path from an upload to the detail page. Nothing here approves on its
 * own: every decision is a moderator's request, recorded with the moderator's id.
 *
 * The routes declare `LISTING_MODERATE`, which the admin factory checks BEFORE these bodies
 * run, so a refused permission never reaches a row lookup.
 *
 * @module routes/listing-video/listing-video-moderation
 */
import type { ListingVideoAssetRow } from '@repo/db';
import {
    ListingVideoModerationBodySchema,
    type ListingVideoReviewItem,
    ListingVideoReviewItemSchema,
    type ListingVideoReviewListSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import type { z } from 'zod';
import { setAuditChangedFields } from '../../middlewares/admin-mutation-audit';
import { toOwnerView } from '../../services/accommodation-video/accommodation-video.service';
import {
    getListingVideoModel,
    type ListingVideoStoreVertical
} from '../../services/listing-video/listing-video-store';
import { resolveVideoProvider } from '../../utils/accommodation-video/resolve-video-provider';
import { getActorFromContext } from '../../utils/actor';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { getPaginationResponse } from '../../utils/pagination';
import { videoModerationRefusalResponse } from '../../utils/video-moderation-refusal';
import { VIDEO_MODERATION_AUDIT } from './video-audit-fields';

/** Default and maximum page size of the review queue. */
const DEFAULT_PAGE_SIZE = 20;

/** Builds the admin view of one listing video row. */
const toReviewItem = (row: ListingVideoAssetRow): ListingVideoReviewItem =>
    ListingVideoReviewItemSchema.parse({
        ...toOwnerView({
            row: { ...row, accommodationId: row.listingId },
            provider: resolveVideoProvider()
        }),
        listingId: row.listingId
    });

/**
 * Body of `GET /videos/review`: the ready, live videos of the vertical still waiting for a
 * review, oldest first. Previews are private, so the response is never cached.
 *
 * @param input.ctx - Request context.
 * @param input.vertical - Venue or experience.
 * @param input.query - The parsed `page` and `pageSize`.
 * @returns The queue page.
 */
export async function handleListPendingListingVideos(input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly query: Record<string, unknown> | undefined;
}): Promise<z.infer<typeof ListingVideoReviewListSchema>> {
    input.ctx.header('Cache-Control', 'no-store');
    const page = Number(input.query?.page ?? 1);
    const pageSize = Number(input.query?.pageSize ?? DEFAULT_PAGE_SIZE);
    const { rows, total } = await getListingVideoModel({
        vertical: input.vertical
    }).listPendingReview({
        limit: pageSize,
        offset: (page - 1) * pageSize
    });
    return {
        items: rows.map(({ asset, listing, owner }) => ({
            ...toReviewItem(asset),
            listing,
            owner
        })),
        pagination: getPaginationResponse(total, { page, pageSize })
    };
}

/**
 * Body of `PATCH /{id}/videos/{assetId}/moderation`: records the moderator's decision on a
 * live, ready video of that listing and revalidates its public page.
 *
 * A video that is not live on that listing (another listing's id, a deleted or unprocessed
 * video) answers 404: the decision is never applied across listings, and an owner's delete
 * wins the race against a review. With `expectedState`, a video somebody else already resolved
 * answers 409 (HOS-4143). Neither refusal revalidates the listing.
 *
 * @param input.ctx - Request context.
 * @param input.vertical - Venue or experience.
 * @param input.listingId - Path listing id.
 * @param input.assetId - Path video id.
 * @param input.body - The request body (validated again here).
 * @returns The reviewed video, or a 404 or 409 response.
 */
export async function handleModerateListingVideo(input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
    readonly assetId: string;
    readonly body: Record<string, unknown>;
}): Promise<Response | ListingVideoReviewItem> {
    const { ctx, vertical, listingId } = input;
    ctx.header('Cache-Control', 'no-store');
    const parsed = ListingVideoModerationBodySchema.parse(input.body);
    const outcome = await getListingVideoModel({ vertical }).recordModeration({
        id: input.assetId,
        listingId,
        decision: parsed.decision,
        reviewerId: getActorFromContext(ctx).id,
        rejectionReason: parsed.rejectionReason ?? null,
        expectedState: parsed.expectedState
    });
    if (outcome.kind !== 'updated') {
        return videoModerationRefusalResponse({ ctx, refusal: outcome });
    }
    setAuditChangedFields(ctx, VIDEO_MODERATION_AUDIT.effectiveFields);
    await getListingPublicationPorts().afterCommit.revalidate({
        vertical,
        listingIds: [listingId]
    });
    return toReviewItem(outcome.row);
}
