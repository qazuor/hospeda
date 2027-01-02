/**
 * GET /api/v1/protected/accommodations/:id/units/stats (HOS-55)
 *
 * What happened with each unit group of an owned complex or hotel in the last 30 days. It needs
 * `view_unit_stats` in the plan of the owner, whoever reads; another owner's listing is a 404.
 *
 * @module routes/accommodation/protected/units/unitStats
 */
import {
    AccommodationIdSchema,
    OwnerUnitStatsSchema,
    type UnitStatsQuery,
    UnitStatsQuerySchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { unitResult, unitStatsService } from './unit-routes.shared';

/** Reads the statistics by unit group of an owned complex or hotel. */
export const protectedUnitStatsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/units/stats',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'READ_OWN',
        idParam: 'id',
        capabilities: ['view_unit_stats']
    },
    summary: 'Get the statistics by unit group of an own complex or hotel',
    description:
        'Returns how many times each live group was opened, its inquiries, its WhatsApp clicks and ' +
        'its occupancy over the last 30 days, today included. The totals are of the whole listing ' +
        'and not the sum of the rows: an inquiry for two groups is one, and a deleted group still ' +
        'counts. Inquiries that name no group come apart in generalInquiries. Without ' +
        'view_unit_stats it answers 403 ENTITLEMENT_REQUIRED, and a common listing 422 ' +
        'FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestQuery: UnitStatsQuerySchema.shape,
    responseSchema: OwnerUnitStatsSchema,
    handler: async (ctx, params, _body, query) =>
        unitResult(
            await unitStatsService.get({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                days: (query as UnitStatsQuery).days
            })
        ),
    options: {
        customRateLimit: { requests: 30, windowMs: 60_000 }
    }
});
