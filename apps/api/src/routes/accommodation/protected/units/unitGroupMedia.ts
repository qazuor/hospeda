/**
 * The photos of a unit group of an owned complex or hotel (HOS-55). All its units show them, and
 * the first one is the cover of the group. They have a cap of their own, `max_photos_per_unit`.
 */
import {
    LimitKeyEnum,
    OwnerUnitGroupPhotoSchema,
    UnitGroupHttpParamsSchema,
    type UnitGroupPhotoHttpBody,
    UnitGroupPhotoHttpBodySchema,
    type UnitGroupPhotoOrderHttp,
    UnitGroupPhotoOrderHttpSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { readListingPhotoCap } from '../../../../utils/listing-access/photo-allowance';
import { unitGroupPhotoLimit } from '../../../../utils/listing-access/photo-limit';
import { resolveOwnedUploadMedia } from '../../../../utils/media/owned-upload-media';
import { deleteRefusedUpload, notingUpload } from '../../../../utils/media/refused-upload';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { unitGroupMediaService, unitResult } from './unit-routes.shared';

/** POST /:id/unit-groups/:groupId/media: registers an uploaded image as the group's last photo. */
export const protectedAddUnitGroupPhotoRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}/media',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        idParam: 'id',
        limit: notingUpload({ limit: unitGroupPhotoLimit })
    },
    summary: 'Add a photo to a unit group of an own complex or hotel',
    description:
        'Registers an image already uploaded to the listing as the last photo of the group. The first photo is its cover, and every unit of the group shows them. Each group has its own cap, apart from the one of the listing gallery: a full group answers 403 LIMIT_REACHED with max_photos_per_unit, and the image is deleted.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPhotoHttpBodySchema,
    responseSchema: OwnerUnitGroupPhotoSchema,
    options: { middlewares: [deleteRefusedUpload] },
    handler: async (ctx, params, body) => {
        const accommodationId = params.id as string;
        // HOS-2597: only an image uploaded to this listing, and never a state the caller chose.
        const media = resolveOwnedUploadMedia({
            entityType: 'accommodation',
            entityId: accommodationId,
            media: body as UnitGroupPhotoHttpBody
        });
        const maxPhotos = await readListingPhotoCap({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: accommodationId,
            key: LimitKeyEnum.MAX_PHOTOS_PER_UNIT
        });
        return unitResult(
            await unitGroupMediaService.add({
                actor: getActorFromContext(ctx),
                accommodationId,
                groupId: params.groupId as string,
                media,
                maxPhotos
            })
        );
    }
});

/** PUT /:id/unit-groups/:groupId/media/order: orders the photos of a group. */
export const protectedReorderUnitGroupPhotosRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}/media/order',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Order the photos of a unit group of an own complex or hotel',
    description:
        'Sets the order of the photos of the group. The list names every visible photo of the group exactly once, and the first one becomes its cover.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPhotoOrderHttpSchema,
    responseSchema: UnitGroupPhotoOrderHttpSchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await unitGroupMediaService.reorder({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                groupId: params.groupId as string,
                mediaIds: (body as UnitGroupPhotoOrderHttp).mediaIds
            })
        )
});
