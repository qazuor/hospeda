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
import { updateWithStaffSeoI18n } from '../../../services/translation/staff-seo-i18n-pairs';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { deleteRemovedDestinationPhotos } from '../../../utils/media/removed-destination-photos';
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

        const before =
            body.media === undefined
                ? undefined
                : await destinationService.getById(actor, id as string);

        // HOS-3199 / HOS-3201: a SeoEditor `seoI18n` edit is merged into the
        // stored value and recorded as MANUAL pairs in the update's transaction.
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: id as string,
            body,
            update: ({ data, ctx: txCtx }) =>
                destinationService.update(
                    actor,
                    id as string,
                    data as DestinationUpdateInput,
                    txCtx
                )
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        if (before?.data) {
            await deleteRemovedDestinationPhotos({
                destinationId: before.data.id,
                before: before.data.media,
                after: result.data?.media
            });
        }

        return result.data;
    }
});
