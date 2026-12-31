/**
 * POST /api/v1/admin/accommodations/:id/units/occupancy/batch (HOS-55, U13.1)
 *
 * Blocks or frees a range of nights in several units of any complex or hotel, all or none, as its
 * owner does (`protected/units/occupancyBatch.ts`). The plan that has to include the calendar is
 * the one of the owner. The calendar is read with `GET /:id/occupancy`, whose rows name the unit.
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
import { createAdminRoute } from '../../../../utils/route-factory';
import { unitOccupancyService, unitResult } from '../../protected/units/unit-routes.shared';
import { asSupport, FOREIGN_EDIT } from './unit-admin.shared';

/** Blocks or frees nights by hand. Answers what those units have in the range afterwards. */
export const adminUnitOccupancyBatchRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/units/occupancy/batch',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'write' },
        idParam: 'id'
    },
    requiredPermissions: [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE, FOREIGN_EDIT],
    summary: 'Block or free nights in several units of a complex or hotel (admin)',
    description:
        'Applies to every unit or to none. The night of "to" is the check-out and is not touched. Blocking a taken night answers 409 UNIT_DATES_TAKEN. Freeing removes only what was blocked by hand.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitOccupancyBatchHttpBodySchema,
    responseSchema: UnitOccupancyBatchResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        unitResult(
            await asSupport(ctx)(() =>
                unitOccupancyService.applyBatch({
                    ...(body as UnitOccupancyBatchHttpBody),
                    actor: getActorFromContext(ctx),
                    accommodationId: params.id as string
                })
            )
        )
});
