/**
 * POST /api/v1/admin/venues/:id/verify
 * Verify or unverify a venue listing — Admin endpoint (HOS-3048).
 *
 * Mirrors `POST /api/v1/admin/accommodations/:id/verify`: the dedicated
 * `VenueService.verifyListing()` action sets `isVerified`, `verifiedAt` and `verifiedById`
 * (or clears all three), because the generic update path never accepts them.
 * The public badge is still gated by the owner's `has_verification_badge` entitlement.
 */
import { PermissionEnum, VenueAdminSchema } from '@repo/schemas';
import { ServiceError, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';

const venueService = new VenueService({ logger: apiLogger });

/** Body schema for the verify endpoint. */
const VerifyBodySchema = z.object({
    isVerified: z.boolean()
});

/**
 * POST /api/v1/admin/venues/:id/verify
 * Verify or unverify venue listing — Admin endpoint.
 *
 * Requires `VENUE_VERIFY` permission. Passing `isVerified: false` clears the
 * verification stamp (`verifiedAt`, `verifiedById`).
 */
export const adminVerifyVenueRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/verify',
    summary: 'Verify venue listing',
    description:
        'Sets or clears the verification status of a venue listing. Requires VENUE_VERIFY permission.',
    tags: ['Venue'],
    requiredPermissions: [PermissionEnum.VENUE_VERIFY],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: VerifyBodySchema,
    responseSchema: VenueAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const { isVerified } = VerifyBodySchema.parse(body);

        const result = await venueService.verifyListing(actor, params.id as string, isVerified);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
