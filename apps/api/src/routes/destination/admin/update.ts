/**
 * Admin update destination endpoint
 * Allows admins to update any destination
 */
import {
    DestinationAdminSchema,
    DestinationIdSchema,
    type DestinationUpdateInput,
    DestinationUpdateInputSchema,
    PermissionEnum
} from '@repo/schemas';
import { DestinationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { prepareStaffSeoI18nPairs } from '../../../services/translation/staff-seo-i18n-pairs';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';

const destinationService = new DestinationService({ logger: apiLogger });

/**
 * PUT /api/v1/admin/destinations/:id
 * Update destination - Admin endpoint
 */
export const adminUpdateDestinationRoute = createAdminRoute({
    method: 'put',
    path: '/{id}',
    summary: 'Update destination (admin)',
    description: 'Updates any destination. Admin only.',
    tags: ['Destinations'],
    requiredPermissions: [PermissionEnum.DESTINATION_UPDATE],
    requestParams: {
        id: DestinationIdSchema
    },
    requestBody: DestinationUpdateInputSchema,
    responseSchema: DestinationAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const { id } = params;
        const data = body as DestinationUpdateInput;

        // HOS-3199: a SeoEditor `seoI18n` edit is recorded as MANUAL pairs.
        const seoPairs = await prepareStaffSeoI18nPairs({
            entityType: 'destination',
            entityId: id as string,
            body
        });
        const result = await destinationService.update(actor, id as string, data);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const { entity } = await seoPairs.apply({ updated: result.data });
        return entity;
    }
});
