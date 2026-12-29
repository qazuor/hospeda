/**
 * POST /api/v1/protected/accommodations/:id/units/visibility (HOS-55)
 *
 * Publishes and hides several units of an owned complex or hotel in one request. It is an EDIT of
 * the listing; the cap of the family is checked inside the publication lock.
 *
 * @module routes/accommodation/protected/units/visibility
 */
import {
    AccommodationIdSchema,
    OwnerUnitVisibilitySchema,
    type UnitVisibilityHttpBody,
    UnitVisibilityHttpBodySchema,
    VerticalEnum
} from '@repo/schemas';
import { changeUnitVisibility } from '../../../../services/listing-publication/unit-visibility.service';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { readOwnerUnits } from './getUnits';
import { unitReadService } from './unit-routes.shared';

/** Publishes and hides units of an owned complex or hotel. */
export const protectedUnitVisibilityRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/units/visibility',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Publish and hide units of an own complex or hotel',
    description:
        'Applies the whole request or nothing, and checks the final result, so one unit can take ' +
        'the place of another with the plan full. Publishing needs a published listing (409 ' +
        'LISTING_NOT_PUBLISHED), complete units (422 UNIT_INCOMPLETE) and room in the plan (403 ' +
        'LIMIT_REACHED). A published listing keeps a unit in service (409 LAST_OPERATIVE_UNIT). ' +
        'An unknown unit answers 404. Answers the groups and the usage, as GET /units.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitVisibilityHttpBodySchema,
    responseSchema: OwnerUnitVisibilitySchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const { publish, hide } = body as UnitVisibilityHttpBody;
        await changeUnitVisibility({ actor, accommodationId, publish, hide, unitReadService });
        const { groups, usage } = await readOwnerUnits({ actor, accommodationId });
        return { groups, usage };
    }
});
