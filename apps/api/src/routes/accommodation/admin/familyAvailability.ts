/**
 * GET /api/v1/admin/accommodations/family-availability
 *
 * Tells the panel whether a complex or hotel can be created in the name of an account (HOS-4048).
 * The creation asks the same again, so this only decides what the form offers.
 */
import {
    AccommodationFamilyAvailabilityQuerySchema,
    AccommodationFamilyAvailabilitySchema,
    PermissionEnum
} from '@repo/schemas';
import { canUseAccommodationFamilies } from '@repo/service-core';
import { createAdminRoute } from '../../../utils/route-factory';

/**
 * It asks for what the creation asks for. An account that does not exist answers as one without the
 * function, so the answer says nothing about who exists.
 */
export const adminAccommodationFamilyAvailabilityRoute = createAdminRoute({
    method: 'get',
    path: '/family-availability',
    summary: 'Whether an account can have a complex or hotel (admin)',
    description:
        'Answers whether the complexes and hotels are on for the account that would own the listing. The creation judges it again and answers 422 FAMILY_NOT_AVAILABLE when they are off.',
    tags: ['Accommodations'],
    anyOfPermissions: [
        [PermissionEnum.ACCOMMODATION_CREATE, PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
    ],
    requestQuery: AccommodationFamilyAvailabilityQuerySchema.shape,
    responseSchema: AccommodationFamilyAvailabilitySchema,
    handler: async (_ctx, _params, _body, query) => ({
        isAvailable: await canUseAccommodationFamilies({ userId: query?.ownerId as string })
    })
});
