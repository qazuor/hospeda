/**
 * POST /api/v1/protected/accommodations/:id/units/occupancy/batch (HOS-55)
 *
 * Blocks or frees a range of nights in one or several units of an owned complex or hotel, all or
 * none. Same gate as the calendar of a common listing (`batchOccupancy.ts`): the plan includes the
 * calendar and the actor may manage the occupancy.
 */
import {
    AccommodationIdSchema,
    PermissionEnum,
    type UnitOccupancyBatchHttpBody,
    UnitOccupancyBatchHttpBodySchema,
    UnitOccupancyBatchResponseSchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { unitOccupancyService, unitResult } from './unit-routes.shared';

/** Blocks or frees nights by hand. Answers what those units have in the range afterwards. */
export const protectedUnitOccupancyBatchRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/units/occupancy/batch',
    requiredPermissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE],
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'write' },
        idParam: 'id'
    },
    summary: 'Block or free nights in several units of an own complex or hotel',
    description:
        'Applies to every unit or to none. The night of "to" is the check-out and is not touched. ' +
        'Blocking a taken night, whoever took it, answers 409 UNIT_DATES_TAKEN with the units and ' +
        'their dates. Freeing removes only what was blocked by hand. Up to 300 units, 366 nights ' +
        'and 20,000 rows (units by nights) per request.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitOccupancyBatchHttpBodySchema,
    responseSchema: UnitOccupancyBatchResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        unitResult(
            await unitOccupancyService.applyBatch({
                ...(body as UnitOccupancyBatchHttpBody),
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string
            })
        )
});
