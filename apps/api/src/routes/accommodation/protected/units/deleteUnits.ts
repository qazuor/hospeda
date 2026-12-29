/**
 * Deleting a unit or a whole group of an owned complex or hotel (HOS-4475). With nights taken in
 * the future it asks first: the refusal carries what the owner has to see and the token that
 * confirms it.
 */
import {
    type UnitDeletionQuery,
    UnitDeletionQuerySchema,
    UnitDeletionResponseSchema,
    UnitGroupHttpParamsSchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import type { UnitDeletionResult } from '@repo/service-core';
import { getActorFromContext } from '../../../../utils/actor';
import { getListingPublicationPorts } from '../../../../utils/listing-publication/ports';
import { apiLogger } from '../../../../utils/logger';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { unitDeletionService, unitResult } from './unit-routes.shared';

/**
 * Answers a deletion that is already committed. When guests could see the listing its page is
 * refreshed; a failure there is only logged, because the deletion stands.
 */
async function answerDeleted({
    accommodationId,
    result
}: {
    readonly accommodationId: string;
    readonly result: UnitDeletionResult;
}): Promise<{ readonly deleted: true }> {
    if (result.wasListingPublished) {
        try {
            await getListingPublicationPorts().afterCommit.revalidate({
                vertical: VerticalEnum.ACCOMMODATION,
                listingIds: [accommodationId]
            });
        } catch (error) {
            apiLogger.warn(
                { error, accommodationId },
                'Units deleted, but the page was not refreshed'
            );
        }
    }
    return { deleted: true };
}

/** DELETE /:id/units/:unitId: deletes a unit, and its group when it was the last one. */
export const protectedDeleteUnitRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/units/{unitId}',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Delete a unit of an own complex or hotel',
    description:
        'Deletes a unit, disconnects its calendars and stops its export link. The last unit of a group takes the group with it, and a published listing keeps at least one unit in service. With nights taken from today on it answers 409 UNIT_HAS_FUTURE_OCCUPANCY with the dates and an occupancyToken; sending that token back confirms, unless the dates changed meanwhile.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    requestQuery: UnitDeletionQuerySchema.shape,
    responseSchema: UnitDeletionResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const accommodationId = params.id as string;
        const result = unitResult(
            await unitDeletionService.deleteUnit({
                actor: getActorFromContext(ctx),
                accommodationId,
                unitId: params.unitId as string,
                occupancyToken: (query as UnitDeletionQuery).occupancyToken
            })
        );
        return answerDeleted({ accommodationId, result });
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
        const accommodationId = params.id as string;
        const result = unitResult(
            await unitDeletionService.deleteGroup({
                actor: getActorFromContext(ctx),
                accommodationId,
                groupId: params.groupId as string,
                occupancyToken: (query as UnitDeletionQuery).occupancyToken
            })
        );
        return answerDeleted({ accommodationId, result });
    }
});
