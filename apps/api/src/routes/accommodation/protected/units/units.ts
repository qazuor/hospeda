/**
 * The writes on the units of an owned complex or hotel (HOS-55). Every one is an EDIT of the
 * listing. None publishes or hides a unit by itself; ending a repair may show the listing again.
 */
import {
    type OwnerUnit,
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
import type { Actor } from '@repo/service-core';
import { getActorFromContext } from '../../../../utils/actor';
import { recalculateAfterRepair } from '../../../../utils/listing-publication/repair-recalculation';
import { createProtectedRoute } from '../../../../utils/route-factory';
import {
    type RunContentCall,
    runDirectly,
    toOwnerUnit,
    unitResult,
    unitService
} from './unit-routes.shared';

/**
 * Edits a unit and, when that ends its repair, shows the listing again if it was hidden for it.
 *
 * @param input.actor - Who edits
 * @param input.accommodationId - The complex or hotel
 * @param input.unitId - The unit, which has to be of that listing
 * @param input.data - The fields to change
 * @param input.runContentCall - How the write runs; as is by default
 * @returns The unit as it is answered
 * @throws {ServiceError} The refusal of the service
 */
export async function patchOwnerUnit({
    actor,
    accommodationId,
    unitId,
    data,
    runContentCall = runDirectly
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly unitId: string;
    readonly data: UnitUpdateInput;
    readonly runContentCall?: RunContentCall;
}): Promise<OwnerUnit> {
    const unit = unitResult(
        await runContentCall(() => unitService.patch({ actor, accommodationId, unitId, data }))
    );
    if (unit.repairEnded) await recalculateAfterRepair({ accommodationId });
    return toOwnerUnit(unit);
}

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
    handler: async (ctx, params, body) =>
        patchOwnerUnit({
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string,
            unitId: params.unitId as string,
            data: body as UnitUpdateInput
        })
});
