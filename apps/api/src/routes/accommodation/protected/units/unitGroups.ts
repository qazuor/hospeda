/**
 * The writes on the unit groups of an owned complex or hotel (HOS-55), and on the word the owner
 * uses for the units. Every one is an EDIT of the listing.
 */
import {
    AccommodationIdSchema,
    OwnerUnitGroupSchema,
    OwnerUnitGroupWithUnitsSchema,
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
import { createProtectedRoute } from '../../../../utils/route-factory';
import {
    toOwnerUnitGroup,
    toOwnerUnitGroupWithUnits,
    unitGroupService,
    unitResult
} from './unit-routes.shared';

/** PUT /:id/unit-noun: changes the word. The units keep their names. */
export const protectedSetUnitNounRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/unit-noun',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Change the word for the units of an own complex or hotel',
    description:
        'Changes the word the owner uses for the units (cabins, apartments, bungalows, houses or rooms). The names the units already have do not change.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitNounHttpBodySchema,
    responseSchema: UnitNounHttpBodySchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await unitGroupService.setUnitNoun({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                unitNoun: (body as UnitNounHttpBody).unitNoun
            })
        )
});

/** POST /:id/unit-groups: creates a group with its units, all in draft. */
export const protectedCreateUnitGroupRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Create a unit group in an own complex or hotel',
    description:
        'Creates a group of 1 to 50 identical units, all in draft and with the first free names, and the amenities each one has. The price is in pesos. Up to 50 groups and 300 units per listing.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitGroupCreateHttpBodySchema,
    responseSchema: OwnerUnitGroupWithUnitsSchema,
    handler: async (ctx, params, body) => {
        const { amenityIds, ...data } = body as UnitGroupCreateHttpBody;
        return toOwnerUnitGroupWithUnits(
            unitResult(
                await unitGroupService.create({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    data,
                    amenityIds
                })
            )
        );
    }
});

/** PUT /:id/unit-groups/order: orders the groups. */
export const protectedReorderUnitGroupsRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/order',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Order the unit groups of an own complex or hotel',
    description:
        'Sets the order of the unit groups. The list names every live group of the listing exactly once.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitGroupOrderHttpSchema,
    responseSchema: UnitGroupOrderHttpSchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await unitGroupService.reorder({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                groupIds: (body as UnitGroupOrderHttp).groupIds
            })
        )
});

/** PATCH /:id/unit-groups/:groupId: edits a group over the version the owner was looking at. */
export const protectedPatchUnitGroupRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Edit a unit group of an own complex or hotel',
    description:
        'Changes only the fields sent; null clears a value. The version read with the group is required, and an old one answers 409 STALE_VERSION without saving anything.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitGroupPatchHttpBodySchema,
    responseSchema: OwnerUnitGroupSchema,
    handler: async (ctx, params, body) => {
        const { amenityIds, ...data } = body as UnitGroupPatchHttpBody;
        return toOwnerUnitGroup(
            unitResult(
                await unitGroupService.patch({
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string,
                    groupId: params.groupId as string,
                    data,
                    amenityIds
                })
            )
        );
    }
});
