/**
 * Admin patch destination endpoint
 * Allows admins to partially update any destination
 */
import {
    DestinationAdminSchema,
    DestinationIdSchema,
    DestinationPatchInputSchema,
    PermissionEnum
} from '@repo/schemas';
import { DestinationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { updateWithStaffSeoI18n } from '../../../services/translation/staff-seo-i18n-pairs';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { deleteRemovedDestinationPhotos } from '../../../utils/media/removed-destination-photos';
import { transformApiInputToDomain } from '../../../utils/openapi-schema';
import { createAdminRoute } from '../../../utils/route-factory';

const destinationService = new DestinationService({ logger: apiLogger });

/**
 * PATCH /api/v1/admin/destinations/:id
 * Partial update destination - Admin endpoint
 */
export const adminPatchDestinationRoute = createAdminRoute({
    method: 'patch',
    path: '/{id}',
    summary: 'Partial update destination (admin)',
    description: 'Updates specific fields of any destination. Admin only.',
    tags: ['Destinations'],
    requiredPermissions: [PermissionEnum.DESTINATION_UPDATE],
    requestParams: { id: DestinationIdSchema },
    requestBody: DestinationPatchInputSchema,
    responseSchema: DestinationAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;

        const before =
            body.media === undefined ? undefined : await destinationService.getById(actor, id);

        // HOS-3199 / HOS-3201: a SeoEditor `seoI18n` edit is merged into the
        // stored value and recorded as MANUAL pairs in the update's transaction.
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: id,
            body,
            update: ({ data, ctx: txCtx }) =>
                destinationService.update(
                    actor,
                    id,
                    transformApiInputToDomain(data) as never,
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
    },
    options: {
        customRateLimit: { requests: 20, windowMs: 60000 }
    }
});
