/**
 * Handlers of the owner routes of the own MP4 of a venue or an experience (HOS-3066).
 *
 * The route files (`routes/venue/protected/videoUploads.ts`, `routes/experience/protected/
 * videoUploads.ts` and their `getVideoUpload.ts`) declare each route explicitly, so the static
 * guards read their permissions and listing access where they always do; the body is shared
 * here and keyed by vertical. Same rules and order as the accommodation routes (HOS-2033):
 * input shape (400/413) → existence and ownership (404) → plan or add-on key (403) → upload.
 *
 * @module routes/listing-video/listing-video-handlers
 */
import {
    ACCOMMODATION_VIDEO_MAX_BYTES,
    ACCOMMODATION_VIDEO_MIME_TYPE,
    generateGalleryId,
    MULTIPART_ENVELOPE_SLACK_BYTES
} from '@repo/media';
import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { type Actor, ExperienceService, ServiceError, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
    enforceListingAccess,
    type ListingAccessWithSections
} from '../../middlewares/listing-access';
import {
    deleteAccommodationVideo,
    toOwnerView,
    uploadAccommodationVideo
} from '../../services/accommodation-video/accommodation-video.service';
import {
    getListingVideoModel,
    getListingVideoStore,
    type ListingVideoStoreVertical
} from '../../services/listing-video/listing-video-store';
import { buildEntityFolder } from '../../services/media/upload-helpers';
import { isPublicVideoRow } from '../../utils/accommodation-video/public-hosted-video';
import { resolveVideoProvider } from '../../utils/accommodation-video/resolve-video-provider';
import { getActorFromContext } from '../../utils/actor';
import {
    canUploadListingVideo,
    LISTING_VIDEO_UPLOAD_KEY
} from '../../utils/listing-access/listing-video-eligibility';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { apiLogger } from '../../utils/logger';
import { createErrorResponse } from '../../utils/response-helpers';
import { mediaEntityNotFoundResponse } from '../media/entity-not-found';

/** A service able to read one listing as the caller. */
interface ListingReader {
    getById(actor: Actor, id: string): Promise<{ readonly data?: unknown }>;
}

const READERS: Record<ListingVideoStoreVertical, ListingReader> = {
    [VerticalEnum.VENUE]: new VenueService({ logger: apiLogger }),
    [VerticalEnum.EXPERIENCE]: new ExperienceService({ logger: apiLogger })
};

/** Media folder entity of each vertical. */
const FOLDER_ENTITY = {
    [VerticalEnum.VENUE]: 'venue',
    [VerticalEnum.EXPERIENCE]: 'experience'
} as const satisfies Record<ListingVideoStoreVertical, string>;

/** Reads the owner id of a listing the caller already passed listing access for. */
const readOwnerId = async (input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
}): Promise<string | null> => {
    const result = await READERS[input.vertical].getById(
        getActorFromContext(input.ctx),
        input.listingId
    );
    const owner = (result.data as { ownerId?: string | null } | undefined)?.ownerId;
    return typeof owner === 'string' ? owner : null;
};

/**
 * Body of `POST /{id}/videos/uploads`. Listing access runs HERE, after the multipart is
 * validated, because the error contract orders 400 input shape before 404 ownership.
 *
 * @param input.ctx - Request context.
 * @param input.vertical - Venue or experience.
 * @param input.listingId - Path id.
 * @param input.uploadAccess - The route's declared `EDIT` listing access (kept in the route
 *   file, where the coverage-step inventory reads it).
 * @returns The owner view, or an error response.
 */
export async function handleListingVideoUpload(input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
    readonly uploadAccess: ListingAccessWithSections;
}): Promise<Response | { readonly video: ReturnType<typeof toOwnerView> }> {
    const { ctx, vertical, listingId } = input;
    ctx.header('Cache-Control', 'no-store');
    const contentLength = Number(ctx.req.header('content-length') ?? 0);
    if (contentLength > ACCOMMODATION_VIDEO_MAX_BYTES + MULTIPART_ENVELOPE_SLACK_BYTES) {
        return createErrorResponse(
            {
                code: 'PAYLOAD_TOO_LARGE',
                reason: 'FILE_TOO_LARGE',
                message: 'Video exceeds the size limit'
            },
            ctx,
            413
        );
    }
    let formData: FormData;
    try {
        formData = await ctx.req.formData();
    } catch {
        return createErrorResponse(
            {
                code: 'VALIDATION_ERROR',
                reason: 'INVALID_MULTIPART_DATA',
                message: 'Invalid multipart form data'
            },
            ctx,
            400
        );
    }
    const [file, ...extraFiles] = formData.getAll('file');
    if (!(file instanceof File) || extraFiles.length > 0) {
        return createErrorResponse(
            {
                code: 'VALIDATION_ERROR',
                reason: extraFiles.length > 0 ? 'INVALID_MULTIPART_DATA' : 'MISSING_FILE',
                message: 'Expected exactly one "file" field'
            },
            ctx,
            400
        );
    }

    try {
        await enforceListingAccess({
            ctx,
            params: { id: listingId },
            config: input.uploadAccess,
            tier: 'protected'
        });
    } catch (error) {
        if (error instanceof HTTPException && error.status === 404) {
            return mediaEntityNotFoundResponse({ ctx });
        }
        throw error;
    }
    const ownerId = await readOwnerId({ ctx, vertical, listingId });
    if (!ownerId) return mediaEntityNotFoundResponse({ ctx });

    const { eligible } = await canUploadListingVideo({ vertical, ownerId, listingId });
    if (!eligible) {
        throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required', {
            entitlementKey: LISTING_VIDEO_UPLOAD_KEY[vertical]
        });
    }

    const provider = resolveVideoProvider();
    if (!provider) {
        return createErrorResponse(
            { code: 'CLOUDINARY_NOT_CONFIGURED', message: 'Video upload is not configured' },
            ctx,
            503
        );
    }
    const outcome = await uploadAccommodationVideo({
        accommodationId: listingId,
        buffer: Buffer.from(await file.arrayBuffer()),
        declaredType: file.type || ACCOMMODATION_VIDEO_MIME_TYPE,
        folder: buildEntityFolder(FOLDER_ENTITY[vertical], listingId),
        newToken: generateGalleryId,
        provider,
        store: getListingVideoStore({ vertical })
    });
    if (!outcome.ok) {
        return createErrorResponse(
            { code: outcome.code, reason: outcome.reason, message: outcome.message },
            ctx,
            outcome.status
        );
    }
    return { video: toOwnerView({ row: outcome.data, provider }) };
}

/**
 * Body of `GET /{id}/videos/uploads` (listing access already ran in the factory).
 *
 * @param input.ctx - Request context.
 * @param input.vertical - Venue or experience.
 * @param input.listingId - Path id.
 * @returns The live video (or `null`) and whether visitors currently get it, by the same
 *   row and key rules as the public read.
 */
export async function handleListingVideoGet(input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
}): Promise<{
    readonly video: ReturnType<typeof toOwnerView> | null;
    readonly publiclyVisible: boolean;
}> {
    input.ctx.header('Cache-Control', 'no-store');
    const row = await getListingVideoModel({ vertical: input.vertical }).findLiveByListing({
        listingId: input.listingId
    });
    const ownerId = input.ctx.get('listingAccess')?.subjectId;
    const publiclyVisible =
        row !== null && ownerId && isPublicVideoRow(row)
            ? (
                  await canUploadListingVideo({
                      vertical: input.vertical,
                      ownerId,
                      listingId: input.listingId
                  })
              ).eligible
            : false;
    return {
        publiclyVisible,
        video: row
            ? toOwnerView({
                  row: { ...row, accommodationId: row.listingId },
                  provider: resolveVideoProvider()
              })
            : null
    };
}

/**
 * Body of `DELETE /{id}/videos/uploads/{assetId}` (listing access already ran in the
 * factory). Hides at once, removes at the provider, and revalidates the public page.
 *
 * @param input.ctx - Request context.
 * @param input.vertical - Venue or experience.
 * @param input.listingId - Path id.
 * @param input.assetId - The video to delete.
 * @returns `{ success: true }`, or a 404 when the video is not live on that listing.
 */
export async function handleListingVideoDelete(input: {
    readonly ctx: Context;
    readonly vertical: ListingVideoStoreVertical;
    readonly listingId: string;
    readonly assetId: string;
}): Promise<Response | { readonly success: true }> {
    const { ctx, vertical, listingId } = input;
    ctx.header('Cache-Control', 'no-store');
    const outcome = await deleteAccommodationVideo({
        accommodationId: listingId,
        assetId: input.assetId,
        provider: resolveVideoProvider(),
        store: getListingVideoStore({ vertical })
    });
    if (!outcome.ok) return mediaEntityNotFoundResponse({ ctx });
    await getListingPublicationPorts().afterCommit.revalidate({
        vertical,
        listingIds: [listingId]
    });
    return { success: true };
}
