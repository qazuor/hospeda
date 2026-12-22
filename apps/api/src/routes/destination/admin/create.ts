/**
 * Admin create destination endpoint
 * Allows admins to create new destinations
 */
import {
    DestinationAdminSchema,
    type DestinationCreateInput,
    DestinationCreateInputSchema,
    PermissionEnum
} from '@repo/schemas';
import { DestinationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';

const destinationService = new DestinationService({ logger: apiLogger });

/**
 * POST /api/v1/admin/destinations
 * Create destination - Admin endpoint
 */
export const adminCreateDestinationRoute = createAdminRoute({
    method: 'post',
    path: '/',
    summary: 'Create destination',
    description: 'Creates a new destination. Admin only.',
    tags: ['Destinations'],
    requiredPermissions: [PermissionEnum.DESTINATION_CREATE],
    // HOS-3201: `seoI18n` is written only through the SeoEditor PATCH/PUT
    // (`updateWithStaffSeoI18n`), which records who wrote each pair.
    requestBody: DestinationCreateInputSchema.omit({ seoI18n: true }),
    responseSchema: DestinationAdminSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const data = body as DestinationCreateInput;

        const result = await destinationService.create(actor, data);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
