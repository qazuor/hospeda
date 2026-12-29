/**
 * The common areas of an owned complex or hotel (HOS-55): the pool, the barbecue, the kitchen.
 * The photo of an area is a photo of the general gallery that names it with `commonAreaId`.
 */
import {
    AccommodationIdSchema,
    CommonAreaHttpParamsSchema,
    type CommonAreaInput,
    CommonAreaInputSchema,
    type CommonAreaPatch,
    CommonAreaPatchSchema,
    DeleteResultSchema,
    OwnerCommonAreaSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { commonAreaService, toOwnerCommonArea, unitResult } from './unit-routes.shared';

/** POST /:id/common-areas: creates an area, last in the order. */
export const protectedCreateCommonAreaRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/common-areas',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Create a common area in an own complex or hotel',
    description:
        'Creates a space all the guests share, last in the order. A listing has up to 30: one more answers 400. A common listing answers 422 FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: CommonAreaInputSchema,
    responseSchema: OwnerCommonAreaSchema,
    handler: async (ctx, params, body) =>
        toOwnerCommonArea(
            unitResult(
                await commonAreaService.create({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    data: body as CommonAreaInput
                })
            )
        )
});

/** PATCH /:id/common-areas/:areaId: edits an area. */
export const protectedPatchCommonAreaRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/common-areas/{areaId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Edit a common area of an own complex or hotel',
    description: 'Changes only the fields sent; null clears the description or the schedule.',
    tags: ['Accommodations'],
    requestParams: CommonAreaHttpParamsSchema.shape,
    requestBody: CommonAreaPatchSchema,
    responseSchema: OwnerCommonAreaSchema,
    handler: async (ctx, params, body) =>
        toOwnerCommonArea(
            unitResult(
                await commonAreaService.patch({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    areaId: params.areaId as string,
                    data: body as CommonAreaPatch
                })
            )
        )
});

/** DELETE /:id/common-areas/:areaId: deletes an area and keeps its photos. */
export const protectedDeleteCommonAreaRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/common-areas/{areaId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Delete a common area of an own complex or hotel',
    description:
        'Deletes the area. Its photos stay in the general gallery, in the same order and without the area.',
    tags: ['Accommodations'],
    requestParams: CommonAreaHttpParamsSchema.shape,
    responseSchema: DeleteResultSchema,
    handler: async (ctx, params) => {
        unitResult(
            await commonAreaService.remove({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                areaId: params.areaId as string
            })
        );
        return { success: true };
    }
});
