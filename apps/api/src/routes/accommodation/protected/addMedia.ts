import {
    AccommodationIdSchema,
    type AccommodationMediaAddInput,
    type AccommodationMediaAddPayload,
    AccommodationMediaAddPayloadSchema,
    AccommodationMediaSingleOutputSchema,
    LimitKeyEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { getActorFromContext } from '../../../utils/actor';
import { readListingPhotoCap } from '../../../utils/listing-access/photo-allowance';
import { accommodationGalleryPhotoLimit } from '../../../utils/listing-access/photo-limit';
import { apiLogger } from '../../../utils/logger';
import { resolveOwnedUploadMedia } from '../../../utils/media/owned-upload-media';
import { deleteRefusedUpload, notingUpload } from '../../../utils/media/refused-upload';
import { createProtectedRoute } from '../../../utils/route-factory';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * POST /api/v1/protected/accommodations/:id/media
 * Add a photo to an accommodation gallery — Protected endpoint
 *
 * Permission model (SPEC-204): service layer `accommodationService.addMedia`
 * calls `_canUpdate(actor, accommodation)` which enforces
 * `ACCOMMODATION_UPDATE_ANY` OR (`ACCOMMODATION_UPDATE_OWN` + ownership).
 * Route requires `EDIT_ACCOMMODATION_INFO` entitlement (granted on all host plans)
 * plus the owner gallery photo limit in listing access.
 */
export const protectedAddMediaRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/media',
    summary: 'Add photo to accommodation gallery (owner)',
    description:
        'Register an already-uploaded URL as a new accommodation_media row. ' +
        'Requires EDIT_ACCOMMODATION_INFO entitlement. Plan photo cap is enforced ' +
        'on the owner. The service layer enforces UPDATE_OWN + ownership.',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        idParam: 'id',
        limit: notingUpload({
            limit: accommodationGalleryPhotoLimit
        })
    },
    tags: ['Accommodations', 'Media'],
    protectedTag: false,
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: AccommodationMediaAddPayloadSchema,
    responseSchema: AccommodationMediaSingleOutputSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;

        // Listing access already checked the owner's visible gallery limit.
        const accommodation = await accommodationService.getById(actor, accommodationId);
        if (accommodation.error || !accommodation.data) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
        }

        // ── Owner media guard (HOS-2597) ─────────────────────────────────────
        // The server decides the moderation state, never the caller: only a
        // URL our own upload endpoint produced (this entity's Cloudinary
        // folder) is accepted, the caller's `moderationState` is stripped, and
        // `publicId` is filled from the URL. A foreign URL is a 400 thrown
        // here, after listing access — a non-owner still gets 404/403 first.
        const media = resolveOwnedUploadMedia({
            entityType: 'accommodation',
            entityId: accommodationId,
            media: body as AccommodationMediaAddPayload
        });

        // ── Delegate to service ───────────────────────────────────────────────
        const input: AccommodationMediaAddInput = {
            accommodationId,
            media
        };

        // HOS-55: a complex or hotel judges the cap again under the lock of the listing.
        const limits =
            accommodation.data.family === 'SINGLE'
                ? undefined
                : {
                      maxPhotos: await readListingPhotoCap({
                          vertical: VerticalEnum.ACCOMMODATION,
                          listingId: accommodationId,
                          key: LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION
                      })
                  };
        const result = await accommodationService.addMedia(actor, input, undefined, limits);

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return result.data;
    },
    options: { middlewares: [deleteRefusedUpload] }
});
