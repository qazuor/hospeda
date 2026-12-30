/**
 * The units of any complex or hotel, for the team (HOS-55, U13.1): the read and the writes of the
 * owner (`protected/units/`), with the same rules. The maximum of the plan is the one of the owner
 * of the listing. Each write leaves the record of a support edit.
 */
import {
    AccommodationIdSchema,
    OwnerUnitSchema,
    OwnerUnitsAddedSchema,
    OwnerUnitsSchema,
    OwnerUnitVisibilitySchema,
    PermissionEnum,
    type UnitAddHttpBody,
    UnitAddHttpBodySchema,
    type UnitDeletionQuery,
    UnitDeletionQuerySchema,
    UnitDeletionResponseSchema,
    UnitGroupHttpParamsSchema,
    UnitHttpParamsSchema,
    type UnitUpdateInput,
    UnitUpdateSchema,
    type UnitVisibilityHttpBody,
    UnitVisibilityHttpBodySchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createAdminRoute } from '../../../../utils/route-factory';
import { readOwnerUnits } from '../../protected/units/getUnits';
import {
    toOwnerUnit,
    unitDeletionService,
    unitResult,
    unitService
} from '../../protected/units/unit-routes.shared';
import { patchOwnerUnit } from '../../protected/units/units';
import { changeOwnerUnitVisibility } from '../../protected/units/visibility';
import { asSupport, EDIT_UNITS } from './unit-admin.shared';

/** GET /:id/units: the groups with their units, and the usage against the owner's plan. */
export const adminGetUnitsRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/units',
    requiredPermissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
    summary: 'List the units of a complex or hotel (admin)',
    description:
        'Returns the unit groups in order with their units, and how many units are published against the maximum of the plan of the owner (null when it has none). A common listing answers 422 FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: OwnerUnitsSchema,
    handler: async (ctx, params) =>
        readOwnerUnits({ actor: getActorFromContext(ctx), accommodationId: params.id as string })
});

/** POST /:id/unit-groups/:groupId/units: adds units like the ones of the group. */
export const adminAddUnitsRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/unit-groups/{groupId}/units',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Add units to a group of a complex or hotel (admin)',
    description: 'Adds 1 to 50 units in draft. Answers only the new units.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitAddHttpBodySchema,
    responseSchema: OwnerUnitsAddedSchema,
    handler: async (ctx, params, body) => {
        const { units } = unitResult(
            await asSupport(ctx)(() =>
                unitService.addToGroup({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    groupId: params.groupId as string,
                    count: (body as UnitAddHttpBody).count
                })
            )
        );
        return { units: units.map(toOwnerUnit) };
    }
});

/** POST /:id/units/visibility: publishes and hides units, all or nothing. */
export const adminUnitVisibilityRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/units/visibility',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Publish and hide units of a complex or hotel (admin)',
    description:
        'Applies the whole request or nothing, within the maximum of the plan of the owner (403 LIMIT_REACHED). Answers the groups and the usage, as GET /units.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitVisibilityHttpBodySchema,
    responseSchema: OwnerUnitVisibilitySchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        changeOwnerUnitVisibility({
            ...(body as UnitVisibilityHttpBody),
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            runContentCall: asSupport(ctx)
        })
});

/** PATCH /:id/units/:unitId: renames a unit or takes it out of service. */
export const adminPatchUnitRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}/units/{unitId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Edit a unit of a complex or hotel (admin)',
    description:
        'Renames a unit or takes it in or out of service. A published listing keeps at least one unit in service.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: UnitUpdateSchema,
    responseSchema: OwnerUnitSchema,
    handler: async (ctx, params, body) =>
        patchOwnerUnit({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            unitId: params.unitId as string,
            data: body as UnitUpdateInput,
            runContentCall: asSupport(ctx)
        })
});

/** DELETE /:id/units/:unitId: deletes a unit, and its group when it was the last one. */
export const adminDeleteUnitRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/units/{unitId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Delete a unit of a complex or hotel (admin)',
    description:
        'With nights taken from today on it answers 409 UNIT_HAS_FUTURE_OCCUPANCY with the dates and an occupancyToken; sending it back confirms, unless the dates changed meanwhile.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestQuery: UnitDeletionQuerySchema.shape,
    responseSchema: UnitDeletionResponseSchema,
    handler: async (ctx, params, _body, query) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitDeletionService.deleteUnit({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    unitId: params.unitId as string,
                    occupancyToken: (query as UnitDeletionQuery).occupancyToken
                })
            )
        )
});
