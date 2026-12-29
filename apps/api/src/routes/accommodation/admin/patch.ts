/**
 * Admin patch accommodation endpoint
 * Allows admins to partially update any accommodation
 */
import {
    AccommodationAdminSchema,
    AccommodationIdSchema,
    AccommodationPatchInputSchema,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { runListingContentCall } from '../../../middlewares/listing-access';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { transformApiInputToDomain } from '../../../utils/openapi-schema';
import { createAdminRoute } from '../../../utils/route-factory';

// The publish-deps (trial eligibility + local trial) went down with the legacy
// billing system (HOS-1416); `publishDeps` is optional in `AccommodationService`.
const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * PATCH /api/v1/admin/accommodations/:id
 * Partial update accommodation - Admin endpoint
 *
 * See `adminUpdateAccommodationRoute` for the permission model rationale
 * (SPEC-143 Finding #14). Route only enforces admin-panel access; the
 * service-layer `checkCanUpdate` enforces ACCOMMODATION_UPDATE_ANY or
 * (ACCOMMODATION_UPDATE_OWN + ownership).
 */
export const adminPatchAccommodationRoute = createAdminRoute({
    method: 'patch',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    path: '/{id}',
    summary: 'Partial update accommodation (admin)',
    description:
        'Updates specific fields of an accommodation. Requires admin-panel access; the service layer enforces UPDATE_ANY or (UPDATE_OWN + ownership).',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: AccommodationPatchInputSchema,
    responseSchema: AccommodationAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const domainInput = transformApiInputToDomain(body);

        const result = await runListingContentCall({
            ctx,
            run: () => accommodationService.update(actor, id, domainInput as never)
        });

        if (result.error) {
            throw new ServiceError(
                result.error.code,
                result.error.message,
                result.error.details,
                result.error.reason
            );
        }

        return result.data;
    },
    options: {
        customRateLimit: { requests: 20, windowMs: 60000 }
    }
});
