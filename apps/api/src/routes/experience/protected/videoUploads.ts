/**
 * Owner write routes of the own MP4 of an experience listing (HOS-3066), the same contract as
 * the accommodation ones (HOS-2033).
 *
 * - `POST   /{id}/videos/uploads`            bounded multipart upload (one `file` field)
 * - `GET    /{id}/videos/uploads`            lives in `getVideoUpload.ts` (closed-list read)
 * - `DELETE /{id}/videos/uploads/{assetId}`  hide at once, remove at the provider
 *
 * Permission (403) precedes request shape (400), then existence and ownership (404, a
 * foreign listing included), then the `can_upload_experience_video` key from the plan or a listing add-on (403).
 * Every response is `no-store`: the bodies carry private signed previews.
 */
import {
    DeleteResultSchema,
    ListingVideoAssetIdSchema,
    ListingVideoUploadStatusSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    handleListingVideoDelete,
    handleListingVideoUpload
} from '../../listing-video/listing-video-handlers';

const EXPERIENCE_ID_SCHEMA = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/**
 * Listing access of the UPLOAD, run INSIDE the handler (as the accommodation route does) and
 * not by the route factory: the error contract orders 400 input shape before 404 ownership,
 * and a multipart body is not something the factory can validate before its listing step.
 */
const UPLOAD_LISTING_ACCESS = {
    listingAccess: { vertical: VerticalEnum.EXPERIENCE, operation: 'EDIT', idParam: 'id' }
} as const;

const VIDEO_WRITE_PERMISSIONS = [
    [PermissionEnum.EXPERIENCE_EDIT_OWN, PermissionEnum.EXPERIENCE_EDIT_ALL]
] as const;

/** POST /api/v1/protected/experiences/{id}/videos/uploads */
export const protectedUploadExperienceVideoRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/videos/uploads',
    summary: 'Upload an MP4 video to an experience listing (owner)',
    description:
        'Uploads one own MP4 (max 50 MiB, 60 s, 1920x1080) after ownership, plan and quota ' +
        'checks. The video stays private until a moderator approves it.',
    tags: ['Experience', 'Media'],
    protectedTag: false,
    anyOfPermissions: VIDEO_WRITE_PERMISSIONS,
    requestParams: { id: EXPERIENCE_ID_SCHEMA },
    responseSchema: ListingVideoUploadStatusSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleListingVideoUpload({
            ctx,
            vertical: VerticalEnum.EXPERIENCE,
            listingId: params.id as string,
            uploadAccess: UPLOAD_LISTING_ACCESS.listingAccess
        }),
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: 60_000,
                max: 5,
                keyPrefix: 'upload:experience-video'
            })
        ]
    }
});

/** DELETE /api/v1/protected/experiences/{id}/videos/uploads/{assetId} */
export const protectedDeleteExperienceVideoRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/videos/uploads/{assetId}',
    summary: 'Delete the experience video (owner)',
    description:
        'Hides the video at once and removes the provider original and derivatives. An owner ' +
        'can always delete, including after a plan downgrade. A transient provider failure is ' +
        'retried by a background job.',
    tags: ['Experience', 'Media'],
    protectedTag: false,
    anyOfPermissions: VIDEO_WRITE_PERMISSIONS,
    // Ownership + permission only (READ_OWN: no plan key, no coverage, every non-purged state):
    // an owner can always see and remove their own video, even after losing the entitlement.
    listingAccess: { vertical: VerticalEnum.EXPERIENCE, operation: 'READ_OWN', idParam: 'id' },
    requestParams: { id: EXPERIENCE_ID_SCHEMA, assetId: ListingVideoAssetIdSchema },
    responseSchema: DeleteResultSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleListingVideoDelete({
            ctx,
            vertical: VerticalEnum.EXPERIENCE,
            listingId: params.id as string,
            assetId: params.assetId as string
        })
});
