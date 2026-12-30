/**
 * The writes of the team on the unit groups of any complex or hotel, and on the word for its units
 * (HOS-55, U13.1). They are the ones of the owner (`protected/units/unitGroups.ts`), with the same
 * rules, and each one leaves the record of a support edit.
 */
import {
    AccommodationIdSchema,
    OwnerUnitGroupSchema,
    OwnerUnitGroupWithUnitsSchema,
    type UnitDeletionQuery,
    UnitDeletionQuerySchema,
    UnitDeletionResponseSchema,
    type UnitGroupCreateHttpBody,
    UnitGroupCreateHttpBodySchema,
    UnitGroupHttpParamsSchema,
    type UnitGroupOrderHttp,
    UnitGroupOrderHttpSchema,
    type UnitGroupPatchHttpBody,
    UnitGroupPatchHttpBodySchema,
    type UnitNounHttpBody,
    UnitNounHttpBodySchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createAdminRoute } from '../../../../utils/route-factory';
import {
    toOwnerUnitGroup,
    toOwnerUnitGroupWithUnits,
    unitDeletionService,
    unitGroupService,
    unitResult
} from '../../protected/units/unit-routes.shared';
import { asSupport, EDIT_UNITS } from './unit-admin.shared';

/** PUT /:id/unit-noun: changes the word. The units keep their names. */
export const adminSetUnitNounRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/unit-noun',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Change the word for the units of a complex or hotel (admin)',
    description: 'The names the units already have do not change.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitNounHttpBodySchema,
    responseSchema: UnitNounHttpBodySchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitGroupService.setUnitNoun({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    unitNoun: (body as UnitNounHttpBody).unitNoun
                })
            )
        )
});

/** POST /:id/unit-groups: creates a group with its units, all in draft. */
export const adminCreateUnitGroupRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/unit-groups',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Create a unit group in a complex or hotel (admin)',
    description:
        'Creates a group of 1 to 50 identical units, all in draft. The price is in pesos. Up to 50 groups and 300 units per listing.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitGroupCreateHttpBodySchema,
    responseSchema: OwnerUnitGroupWithUnitsSchema,
    handler: async (ctx, params, body) => {
        const { amenityIds, ...data } = body as UnitGroupCreateHttpBody;
        return toOwnerUnitGroupWithUnits(
            unitResult(
                await asSupport(ctx)(() =>
                    unitGroupService.create({
                        actor: getActorFromContext(ctx),
                        accommodationId: params.id as string,
                        data,
                        amenityIds
                    })
                )
            )
        );
    }
});

/** PUT /:id/unit-groups/order: orders the groups. */
export const adminReorderUnitGroupsRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/unit-groups/order',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Order the unit groups of a complex or hotel (admin)',
    description: 'The list names every live group of the listing exactly once.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitGroupOrderHttpSchema,
    responseSchema: UnitGroupOrderHttpSchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitGroupService.reorder({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    groupIds: (body as UnitGroupOrderHttp).groupIds
                })
            )
        )
});

/** PATCH /:id/unit-groups/:groupId: edits a group over the version that was read. */
export const adminPatchUnitGroupRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}/unit-groups/{groupId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Edit a unit group of a complex or hotel (admin)',
    description:
        'Changes only the fields sent; null clears a value. An old version answers 409 STALE_VERSION without saving anything.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPatchHttpBodySchema,
    responseSchema: OwnerUnitGroupSchema,
    handler: async (ctx, params, body) => {
        const { amenityIds, ...data } = body as UnitGroupPatchHttpBody;
        return toOwnerUnitGroup(
            unitResult(
                await asSupport(ctx)(() =>
                    unitGroupService.patch({
                        actor: getActorFromContext(ctx),
                        accommodationId: params.id as string,
                        groupId: params.groupId as string,
                        data,
                        amenityIds
                    })
                )
            )
        );
    }
});

/** DELETE /:id/unit-groups/:groupId: deletes a group with all its units and photos. */
export const adminDeleteUnitGroupRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}/unit-groups/{groupId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    requiredPermissions: EDIT_UNITS,
    summary: 'Delete a unit group of a complex or hotel (admin)',
    description:
        'Deletes a group with its units and photos. With nights taken from today on it answers 409 UNIT_HAS_FUTURE_OCCUPANCY with an occupancyToken; sending it back confirms.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestQuery: UnitDeletionQuerySchema.shape,
    responseSchema: UnitDeletionResponseSchema,
    handler: async (ctx, params, _body, query) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitDeletionService.deleteGroup({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    groupId: params.groupId as string,
                    occupancyToken: (query as UnitDeletionQuery).occupancyToken
                })
            )
        )
});
