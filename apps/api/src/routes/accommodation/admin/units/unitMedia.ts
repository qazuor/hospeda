/**
 * The photos of a unit group of any complex or hotel, for the team (HOS-55, U13.1): the ones of the
 * owner (`protected/units/unitGroupMedia.ts`). The cap, `max_photos_per_unit`, is the one of the
 * plan of the owner, and only an image uploaded to that listing is taken.
 */
import {
    OwnerUnitGroupPhotoSchema,
    OwnerUnitGroupPhotosSchema,
    PermissionEnum,
    UnitGroupHttpParamsSchema,
    type UnitGroupPhotoHttpBody,
    UnitGroupPhotoHttpBodySchema,
    type UnitGroupPhotoOrderHttp,
    UnitGroupPhotoOrderHttpSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { unitGroupPhotoLimit } from '../../../../utils/listing-access/photo-limit';
import { createAdminRoute } from '../../../../utils/route-factory';
import { unitGroupMediaService, unitResult } from '../../protected/units/unit-routes.shared';
import {
    addOwnerUnitGroupPhoto,
    readOwnerUnitGroupPhotos
} from '../../protected/units/unitGroupMedia';
import { asSupport, FOREIGN_EDIT } from './unit-admin.shared';

const requiredPermissions = [PermissionEnum.ACCOMMODATION_GALLERY_MANAGE, FOREIGN_EDIT];

/** GET /:id/unit-groups/:groupId/media: the photos of a group, and the maximum of its owner. */
export const adminGetUnitGroupPhotosRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/unit-groups/{groupId}/media',
    requiredPermissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
    summary: 'List the photos of a unit group of a complex or hotel (admin)',
    description:
        'Returns every visible photo of the group in order, whatever its moderation state, and the maximum of the plan of the owner per group (null when it has none). The first photo is the cover of the group. The archived ones come apart in archivedMedia.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    responseSchema: OwnerUnitGroupPhotosSchema,
    handler: async (ctx, params) =>
        readOwnerUnitGroupPhotos({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            groupId: params.groupId as string
        })
});

/** POST /:id/unit-groups/:groupId/media: registers an uploaded image as the group's last photo. */
export const adminAddUnitGroupPhotoRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/unit-groups/{groupId}/media',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        idParam: 'id',
        limit: unitGroupPhotoLimit
    },
    requiredPermissions,
    summary: 'Add a photo to a unit group of a complex or hotel (admin)',
    description:
        'Registers an image already uploaded to the listing as the last photo of the group. A group that is full for the plan of the owner answers 403 LIMIT_REACHED with max_photos_per_unit.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPhotoHttpBodySchema,
    responseSchema: OwnerUnitGroupPhotoSchema,
    handler: async (ctx, params, body) =>
        addOwnerUnitGroupPhoto({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            groupId: params.groupId as string,
            photo: body as UnitGroupPhotoHttpBody,
            runContentCall: asSupport(ctx)
        })
});

/** PUT /:id/unit-groups/:groupId/media/order: orders the photos of a group. */
export const adminReorderUnitGroupPhotosRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/unit-groups/{groupId}/media/order',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions,
    summary: 'Order the photos of a unit group of a complex or hotel (admin)',
    description:
        'The list names every visible photo of the group exactly once, and the first one becomes its cover.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPhotoOrderHttpSchema,
    responseSchema: UnitGroupPhotoOrderHttpSchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitGroupMediaService.reorder({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    groupId: params.groupId as string,
                    mediaIds: (body as UnitGroupPhotoOrderHttp).mediaIds
                })
            )
        )
});
