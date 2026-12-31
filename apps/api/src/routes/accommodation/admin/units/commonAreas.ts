/**
 * The common areas of any complex or hotel, for the team (HOS-55, U13.1): the ones of the owner
 * (`protected/units/commonAreas.ts`), with the same rules and the record of a support edit.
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
    OwnerCommonAreasSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createAdminRoute } from '../../../../utils/route-factory';
import { readOwnerCommonAreas } from '../../protected/units/getCommonAreas';
import {
    commonAreaService,
    toOwnerCommonArea,
    unitResult
} from '../../protected/units/unit-routes.shared';
import { asSupport, EDIT_UNITS } from './unit-admin.shared';

/** GET /:id/common-areas: the areas in order, with the ids of their photos. */
export const adminGetCommonAreasRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/common-areas',
    requiredPermissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
    summary: 'List the common areas of a complex or hotel (admin)',
    description:
        'Returns the common areas in order, each with the ids of its visible photos. A common listing answers 422 FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: OwnerCommonAreasSchema,
    handler: async (ctx, params) =>
        readOwnerCommonAreas({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string
        })
});

/** POST /:id/common-areas: creates an area, last in the order. */
export const adminCreateCommonAreaRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/common-areas',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Create a common area in a complex or hotel (admin)',
    description: 'Creates a space all the guests share. A listing has up to 30.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: CommonAreaInputSchema,
    responseSchema: OwnerCommonAreaSchema,
    handler: async (ctx, params, body) =>
        toOwnerCommonArea(
            unitResult(
                await asSupport(ctx)(() =>
                    commonAreaService.create({
                        actor: getActorFromContext(ctx),
                        accommodationId: params.id as string,
                        data: body as CommonAreaInput
                    })
                )
            )
        )
});

/** PATCH /:id/common-areas/:areaId: edits an area. */
export const adminPatchCommonAreaRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}/common-areas/{areaId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Edit a common area of a complex or hotel (admin)',
    description: 'Changes only the fields sent; null clears the description or the schedule.',
    tags: ['Accommodations'],
    requestParams: CommonAreaHttpParamsSchema.shape,
    requestBody: CommonAreaPatchSchema,
    responseSchema: OwnerCommonAreaSchema,
    handler: async (ctx, params, body) =>
        toOwnerCommonArea(
            unitResult(
                await asSupport(ctx)(() =>
                    commonAreaService.patch({
                        actor: getActorFromContext(ctx),
                        accommodationId: params.id as string,
                        areaId: params.areaId as string,
                        data: body as CommonAreaPatch
                    })
                )
            )
        )
});

/** DELETE /:id/common-areas/:areaId: deletes an area and keeps its photos. */
export const adminDeleteCommonAreaRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/common-areas/{areaId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Delete a common area of a complex or hotel (admin)',
    description: 'Deletes the area. Its photos stay in the general gallery, without the area.',
    tags: ['Accommodations'],
    requestParams: CommonAreaHttpParamsSchema.shape,
    responseSchema: DeleteResultSchema,
    handler: async (ctx, params) => {
        unitResult(
            await asSupport(ctx)(() =>
                commonAreaService.remove({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    areaId: params.areaId as string
                })
            )
        );
        return { success: true };
    }
});
