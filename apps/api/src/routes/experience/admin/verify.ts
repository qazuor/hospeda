/**
 * POST /api/v1/admin/experiences/:id/verify
 * Verify or unverify a experience listing — Admin endpoint (HOS-3048).
 *
 * Mirrors `POST /api/v1/admin/accommodations/:id/verify`: the dedicated
 * `ExperienceService.verifyListing()` action sets `isVerified`, `verifiedAt` and `verifiedById`
 * (or clears all three), because the generic update path never accepts them.
 * The public badge is still gated by the owner's `has_verification_badge` entitlement.
 */
import { ExperienceAdminSchema, PermissionEnum } from '@repo/schemas';
import { ExperienceService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/** Body schema for the verify endpoint. */
const VerifyBodySchema = z.object({
    isVerified: z.boolean()
});

/**
 * POST /api/v1/admin/experiences/:id/verify
 * Verify or unverify experience listing — Admin endpoint.
 *
 * Requires `EXPERIENCE_VERIFY` permission. Passing `isVerified: false` clears the
 * verification stamp (`verifiedAt`, `verifiedById`).
 */
export const adminVerifyExperienceRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/verify',
    summary: 'Verify experience listing',
    description:
        'Sets or clears the verification status of a experience listing. Requires EXPERIENCE_VERIFY permission.',
    tags: ['Experience'],
    requiredPermissions: [PermissionEnum.EXPERIENCE_VERIFY],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: VerifyBodySchema,
    responseSchema: ExperienceAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const { isVerified } = VerifyBodySchema.parse(body);

        const result = await experienceService.verifyListing(
            actor,
            params.id as string,
            isVerified
        );

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
