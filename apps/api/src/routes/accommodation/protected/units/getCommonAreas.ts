/**
 * GET /api/v1/protected/accommodations/:id/common-areas (HOS-55)
 *
 * The common areas of an owned complex or hotel. READ_OWN, so an owner without a plan reads them
 * too; another owner's listing is a 404.
 */
import { AccommodationIdSchema, OwnerCommonAreasSchema, VerticalEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { commonAreaService, toOwnerCommonArea, unitResult } from './unit-routes.shared';

/** Reads the common areas of an owned complex or hotel. */
export const protectedGetCommonAreasRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/common-areas',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'READ_OWN', idParam: 'id' },
    summary: 'List the common areas of an own complex or hotel',
    description:
        'Returns the common areas in order, each with the ids of its visible photos in the order of the gallery. A common listing answers 422 FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: OwnerCommonAreasSchema,
    handler: async (ctx, params) => {
        const { commonAreas } = unitResult(
            await commonAreaService.list({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string
            })
        );
        return {
            commonAreas: commonAreas.map(({ area, mediaIds }) => ({
                ...toOwnerCommonArea(area),
                mediaIds: [...mediaIds]
            }))
        };
    }
});
