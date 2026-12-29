/**
 * What an owned listing is (HOS-55): a common one, a complex or a hotel. It is an EDIT of the
 * listing, open only until its first publication.
 */
import {
    type AccommodationFamilyHttpBody,
    AccommodationFamilyHttpBodySchema,
    AccommodationIdSchema,
    OwnerAccommodationFamilySchema,
    VerticalEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { familyService, unitResult } from './unit-routes.shared';

/** PUT /:id/family: changes the family of a listing that was never published. */
export const protectedChangeFamilyRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/family',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Change an own listing between accommodation, complex and hotel',
    description:
        'Only while the listing was never published: afterwards it answers 409 FAMILY_LOCKED. A common listing gives its price, capacity and calendar to a first unit in draft. Going back to a common listing deletes its units, and without confirmDiscard it answers 409 UNITS_WOULD_BE_DISCARDED.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: AccommodationFamilyHttpBodySchema,
    responseSchema: OwnerAccommodationFamilySchema,
    handler: async (ctx, params, body) =>
        unitResult(
            await familyService.change({
                actor: getActorFromContext(ctx),
                accommodationId: params.id as string,
                data: body as AccommodationFamilyHttpBody
            })
        )
});
