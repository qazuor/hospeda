/**
 * Deleting a unit or a whole group of an owned complex or hotel (HOS-4475). With nights taken in
 * the future it asks first: the refusal carries what the owner has to see and the token that
 * confirms it.
 */
import {
    type OwnerUnitDeletionQuery,
    OwnerUnitDeletionQuerySchema,
    type UnitDeletionQuery,
    UnitDeletionQuerySchema,
    UnitDeletionResponseSchema,
    UnitGroupHttpParamsSchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { unitDeletionService, unitResult } from './unit-routes.shared';

/** DELETE /:id/units/:unitId: deletes a unit, and its group when it was the last one. */
export const protectedDeleteUnitRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/units/{unitId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Delete a unit of an own complex or hotel',
    description:
        'Deletes a unit, disconnects its calendars and stops its export link. The last unit of a group takes the group with it, unless keepGroup=true: then it answers 409 LAST_UNIT_OF_GROUP and deletes nothing. A published listing keeps at least one unit in service. With nights taken from today on it answers 409 UNIT_HAS_FUTURE_OCCUPANCY with the dates and an occupancyToken; sending that token back confirms, unless the dates changed meanwhile.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestQuery: OwnerUnitDeletionQuerySchema.shape,
    responseSchema: UnitDeletionResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const { occupancyToken, keepGroup } = query as OwnerUnitDeletionQuery;
        return unitResult(
            await unitDeletionService.deleteUnit({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                unitId: params.unitId as string,
                occupancyToken,
                keepGroup
            })
        );
    }
});

/** DELETE /:id/unit-groups/:groupId: deletes a group with all its units and photos. */
export const protectedDeleteUnitGroupRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Delete a unit group of an own complex or hotel',
    description:
        'Deletes a group with its units and photos, under the same rules as deleting one unit and with a single occupancyToken for all of them.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestQuery: UnitDeletionQuerySchema.shape,
    responseSchema: UnitDeletionResponseSchema,
    handler: async (ctx, params, _body, query) => {
        return unitResult(
            await unitDeletionService.deleteGroup({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                groupId: params.groupId as string,
                occupancyToken: (query as UnitDeletionQuery).occupancyToken
            })
        );
    }
});
