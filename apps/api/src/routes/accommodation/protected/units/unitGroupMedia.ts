/**
 * The photos of a unit group of an owned complex or hotel (HOS-55). All its units show them, and
 * the first one is the cover of the group. They have a cap of their own, `max_photos_per_unit`.
 */
import {
    LimitKeyEnum,
    type OwnerUnitGroupPhoto,
    OwnerUnitGroupPhotoSchema,
    UnitGroupHttpParamsSchema,
    type UnitGroupPhotoHttpBody,
    UnitGroupPhotoHttpBodySchema,
    type UnitGroupPhotoOrderHttp,
    UnitGroupPhotoOrderHttpSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { getActorFromContext } from '../../../../utils/actor';
import { readListingPhotoCap } from '../../../../utils/listing-access/photo-allowance';
import { unitGroupPhotoLimit } from '../../../../utils/listing-access/photo-limit';
import { resolveOwnedUploadMedia } from '../../../../utils/media/owned-upload-media';
import { createProtectedRoute } from '../../../../utils/route-factory';
import {
    type RunContentCall,
    runDirectly,
    unitGroupMediaService,
    unitResult
} from './unit-routes.shared';

/**
 * Registers an image already uploaded to the listing as the last photo of a group. The cap the
 * service judges under its lock is the one of the OWNER of the listing, whoever adds the photo.
 *
 * @param input.actor - Who adds it
 * @param input.accommodationId - The complex or hotel
 * @param input.groupId - The group, which has to be of that listing
 * @param input.photo - The image and its texts
 * @param input.runContentCall - How the write runs; as is by default
 * @returns The photo
 * @throws {ServiceError} An image of somewhere else (400), or the refusal of the service
 */
export async function addOwnerUnitGroupPhoto({
    actor,
    accommodationId,
    groupId,
    photo,
    runContentCall = runDirectly
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly groupId: string;
    readonly photo: UnitGroupPhotoHttpBody;
    readonly runContentCall?: RunContentCall;
}): Promise<OwnerUnitGroupPhoto> {
    // HOS-2597: only an image uploaded to this listing, and never a state the caller chose.
    const media = resolveOwnedUploadMedia({
        entityType: 'accommodation',
        entityId: accommodationId,
        media: photo
    });
    const maxPhotos = await readListingPhotoCap({
        vertical: VerticalEnum.ACCOMMODATION,
        listingId: accommodationId,
        key: LimitKeyEnum.MAX_PHOTOS_PER_UNIT
    });
    return unitResult(
        await runContentCall(() =>
            unitGroupMediaService.add({ actor, accommodationId, groupId, media, maxPhotos })
        )
    );
}

/** POST /:id/unit-groups/:groupId/media: registers an uploaded image as the group's last photo. */
export const protectedAddUnitGroupPhotoRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}/media',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        idParam: 'id',
        limit: unitGroupPhotoLimit
    },
    summary: 'Add a photo to a unit group of an own complex or hotel',
    description:
        'Registers an image already uploaded to the listing as the last photo of the group. The first photo is its cover, and every unit of the group shows them. Each group has its own cap, apart from the one of the listing gallery: a full group answers 403 LIMIT_REACHED with max_photos_per_unit.',
    tags: ['Accommodations', 'Media'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPhotoHttpBodySchema,
    responseSchema: OwnerUnitGroupPhotoSchema,
    handler: async (ctx, params, body) =>
        addOwnerUnitGroupPhoto({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            groupId: params.groupId as string,
            photo: body as UnitGroupPhotoHttpBody
        })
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
