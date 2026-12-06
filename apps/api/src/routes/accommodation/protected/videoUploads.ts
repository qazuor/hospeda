/**
 * Owner routes of the own-MP4 upload of an accommodation (HOS-2033).
 *
 * - `POST   /{id}/videos/uploads`            bounded multipart upload (one `file` field)
 * - `GET    /{id}/videos/uploads`            status of the listing's video
 * - `DELETE /{id}/videos/uploads/{assetId}`  hide at once, remove at the provider
 *
 * Order of refusals follows the API error contract: 401, 403 (permission, plan), 400
 * (input shape), 404 (listing or asset not the caller's), then business rules (413/422/409).
 * Every response is `no-store`: the bodies carry private signed previews.
 */
import { accommodationVideoAssetModel } from '@repo/db';
import {
    ACCOMMODATION_VIDEO_MAX_BYTES,
    ACCOMMODATION_VIDEO_MIME_TYPE,
    generateGalleryId,
    MULTIPART_ENVELOPE_SLACK_BYTES
} from '@repo/media';
import { supportsVideoDelivery } from '@repo/media/server';
import {
    AccommodationIdSchema,
    AccommodationVideoAssetIdSchema,
    AccommodationVideoUploadStatusSchema,
    DeleteResultSchema,
    EntitlementKeyEnum,
    PermissionEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { enforceListingAccess } from '../../../middlewares/listing-access';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import {
    deleteAccommodationVideo,
    toOwnerView,
    uploadAccommodationVideo,
    type VideoProvider
} from '../../../services/accommodation-video/accommodation-video.service';
import { getMediaProvider } from '../../../services/media';
import { buildEntityFolder } from '../../../services/media/upload-helpers';
import { revalidateAccommodationListing } from '../../../utils/accommodation-video/revalidate-listing';
import { getActorFromContext } from '../../../utils/actor';
import { canUploadAccommodationVideo } from '../../../utils/listing-access/accommodation-video-eligibility';
import { apiLogger } from '../../../utils/logger';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createProtectedRoute } from '../../../utils/route-factory';
import { mediaEntityNotFoundResponse } from '../../media/entity-not-found';

/** Resolves the media provider when it can host video, or `null`. */
const resolveVideoProvider = (): VideoProvider | null => {
    const provider = getMediaProvider();
    return provider !== null && supportsVideoDelivery(provider) ? provider : null;
};

/** Reads the owner id of a listing the caller already passed listing access for. */
const readOwnerId = async (input: {
    readonly ctx: Context;
    readonly accommodationId: string;
}): Promise<string | null> => {
    const service = new AccommodationService({ logger: apiLogger });
    const result = await service.getById(getActorFromContext(input.ctx), input.accommodationId);
    const owner = (result.data as { ownerId?: string | null } | undefined)?.ownerId;
    return typeof owner === 'string' ? owner : null;
};

/**
 * Listing access of the UPLOAD, run INSIDE the handler (as `upload-entity` does) and not by
 * the route factory: the error contract orders 400 input shape before 404 ownership, and a
 * multipart body is not something the factory can validate before its listing step.
 */
const UPLOAD_LISTING_ACCESS = {
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' }
} as const;

/** Actor may manage their own accommodation (permission, never a role). */
const assertOwnerPermission = (ctx: Context): void => {
    const actor = getActorFromContext(ctx);
    if (
        !actor.permissions.includes(PermissionEnum.ACCOMMODATION_UPDATE_OWN) &&
        !actor.permissions.includes(PermissionEnum.ACCOMMODATION_UPDATE_ANY)
    ) {
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden');
    }
};

/** POST /api/v1/protected/accommodations/{id}/videos/uploads */
export const protectedUploadAccommodationVideoRoute = createProtectedRoute({
    method: 'post',
    path: '/{id}/videos/uploads',
    summary: 'Upload an MP4 video to an accommodation (owner)',
    description:
        'Uploads one own MP4 (max 50 MiB, 60 s, 1920x1080) after ownership, plan and quota ' +
        'checks. The video stays private until a moderator approves it.',
    tags: ['Accommodations', 'Media'],
    protectedTag: false,
    requestParams: { id: AccommodationIdSchema },
    responseSchema: AccommodationVideoUploadStatusSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        ctx.header('Cache-Control', 'no-store');
        const accommodationId = params.id as string;
        const provider = resolveVideoProvider();
        if (!provider) {
            return createErrorResponse(
                { code: 'CLOUDINARY_NOT_CONFIGURED', message: 'Video upload is not configured' },
                ctx,
                503
            );
        }

        // 3. Permission (403), then input shape (400), per the error contract.
        assertOwnerPermission(ctx);

        // Bounded read: refuse by declared length before buffering anything.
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
        const file = formData.get('file');
        if (!(file instanceof File)) {
            return createErrorResponse(
                {
                    code: 'VALIDATION_ERROR',
                    reason: 'MISSING_FILE',
                    message: 'Missing required "file" field'
                },
                ctx,
                400
            );
        }

        // 4. Existence and ownership (404), then the plan and state gates (403).
        try {
            await enforceListingAccess({
                ctx,
                params: { id: accommodationId },
                config: UPLOAD_LISTING_ACCESS.listingAccess,
                tier: 'protected'
            });
        } catch (error) {
            if (error instanceof HTTPException && error.status === 404) {
                return mediaEntityNotFoundResponse({ ctx });
            }
            throw error;
        }
        const ownerId = await readOwnerId({ ctx, accommodationId });
        if (!ownerId) return mediaEntityNotFoundResponse({ ctx });

        const { eligible } = await canUploadAccommodationVideo({ ownerId, accommodationId });
        if (!eligible) {
            throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required', {
                entitlementKey: EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO
            });
        }

        const outcome = await uploadAccommodationVideo({
            accommodationId,
            buffer: Buffer.from(await file.arrayBuffer()),
            declaredType: file.type || ACCOMMODATION_VIDEO_MIME_TYPE,
            folder: buildEntityFolder('accommodation', accommodationId),
            newToken: generateGalleryId,
            provider,
            store: accommodationVideoAssetModel
        });
        if (!outcome.ok) {
            return createErrorResponse(
                {
                    code: outcome.code,
                    reason: outcome.reason,
                    message: outcome.message
                },
                ctx,
                outcome.status
            );
        }
        return { video: toOwnerView({ row: outcome.data, provider }) };
    },
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: 60_000,
                max: 5,
                keyPrefix: 'upload:accommodation-video'
            })
        ]
    }
});

/** GET /api/v1/protected/accommodations/{id}/videos/uploads */
export const protectedGetAccommodationVideoRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/videos/uploads',
    summary: 'Status of the accommodation video (owner)',
    description:
        'Returns the live hosted video of the listing with its processing and review state.',
    tags: ['Accommodations', 'Media'],
    protectedTag: false,
    // Ownership + permission only (READ_OWN: no plan key, no coverage, every non-purged state):
    // an owner can always see and remove their own video, even after losing the entitlement.
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'READ_OWN', idParam: 'id' },
    requestParams: { id: AccommodationIdSchema },
    responseSchema: AccommodationVideoUploadStatusSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        ctx.header('Cache-Control', 'no-store');
        assertOwnerPermission(ctx);
        const row = await accommodationVideoAssetModel.findLiveByAccommodation({
            accommodationId: params.id as string
        });
        return { video: row ? toOwnerView({ row, provider: resolveVideoProvider() }) : null };
    }
});

/** DELETE /api/v1/protected/accommodations/{id}/videos/uploads/{assetId} */
export const protectedDeleteAccommodationVideoRoute = createProtectedRoute({
    method: 'delete',
    path: '/{id}/videos/uploads/{assetId}',
    summary: 'Delete the accommodation video (owner)',
    description:
        'Hides the video at once and removes the provider original and derivatives. An owner ' +
        'can always delete, including after a plan downgrade. A transient provider failure is ' +
        'retried by a background job.',
    tags: ['Accommodations', 'Media'],
    protectedTag: false,
    // Ownership + permission only (READ_OWN: no plan key, no coverage, every non-purged state):
    // an owner can always see and remove their own video, even after losing the entitlement.
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'READ_OWN', idParam: 'id' },
    requestParams: { id: AccommodationIdSchema, assetId: AccommodationVideoAssetIdSchema },
    responseSchema: DeleteResultSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        ctx.header('Cache-Control', 'no-store');
        assertOwnerPermission(ctx);
        const accommodationId = params.id as string;
        const outcome = await deleteAccommodationVideo({
            accommodationId,
            assetId: params.assetId as string,
            provider: resolveVideoProvider(),
            store: accommodationVideoAssetModel
        });
        if (!outcome.ok) return mediaEntityNotFoundResponse({ ctx });
        await revalidateAccommodationListing({ accommodationId });
        return { success: true };
    }
});
