/**
 * The writes on the units of an owned complex or hotel (HOS-55). Every one is an EDIT of the
 * listing. None publishes or hides a unit by itself; ending a repair may show the listing again.
 */
import {
    OwnerUnitSchema,
    OwnerUnitsAddedSchema,
    type UnitAddHttpBody,
    UnitAddHttpBodySchema,
    UnitGroupHttpParamsSchema,
    UnitHttpParamsSchema,
    type UnitUpdateInput,
    UnitUpdateSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { recalculateAfterRepair } from '../../../../utils/listing-publication/repair-recalculation';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { toOwnerUnit, unitResult, unitService } from './unit-routes.shared';

/** POST /:id/unit-groups/:groupId/units: adds units like the ones of the group. */
export const protectedAddUnitsRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/unit-groups/{groupId}/units',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Add units to a group of an own complex or hotel',
    description:
        'Adds 1 to 50 units to a group, in draft and with the first free names. They share the price, photos and amenities of the group. Answers only the new units.',
    tags: ['Accommodations'],
    requestParams: UnitGroupHttpParamsSchema.shape,
    requestBody: UnitAddHttpBodySchema,
    responseSchema: OwnerUnitsAddedSchema,
    handler: async (ctx, params, body) => {
        const { units } = unitResult(
            await unitService.addToGroup({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                groupId: params.groupId as string,
                count: (body as UnitAddHttpBody).count
            })
        );
        return { units: units.map(toOwnerUnit) };
    }
});

/** PATCH /:id/units/:unitId: renames a unit or takes it out of service. */
export const protectedPatchUnitRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/units/{unitId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Edit a unit of an own complex or hotel',
    description:
        'Renames a unit or takes it in or out of service. Two units of a listing cannot share a name, and a published listing keeps at least one unit in service.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestBody: UnitUpdateSchema,
    responseSchema: OwnerUnitSchema,
    handler: async (ctx, params, body) => {
        const accommodationId = params.id as string;
        const data = body as UnitUpdateInput;
        const unit = unitResult(
            await unitService.patch({
                actor: getActorFromContext(ctx),
                accommodationId,
                unitId: params.unitId as string,
                data
            })
        );
        if (data.outOfService === false) await recalculateAfterRepair({ accommodationId });
        return toOwnerUnit(unit);
    }
});
