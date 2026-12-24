/**
 * Admin update event endpoint
 * Allows admins to update any event
 */
import {
    EventAdminSchema,
    EventIdSchema,
    type EventUpdateInput,
    EventUpdateInputSchema,
    PermissionEnum
} from '@repo/schemas';
import { EventService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { updateWithStaffSeoI18n } from '../../../services/translation/staff-seo-i18n-pairs';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';

const eventService = new EventService({ logger: apiLogger });

/**
 * PUT /api/v1/admin/events/:id
 * Update event - Admin endpoint
 */
export const adminUpdateEventRoute = createAdminRoute({
    method: 'put',
    path: '/{id}',
    summary: 'Update event (admin)',
    description: 'Updates any event. Admin only.',
    tags: ['Events'],
    requiredPermissions: [PermissionEnum.EVENT_UPDATE],
    requestParams: {
        id: EventIdSchema
    },
    requestBody: EventUpdateInputSchema,
    responseSchema: EventAdminSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const { id } = params;

        // HOS-3199 / HOS-3201: a SeoEditor `seoI18n` edit is merged into the
        // stored value and recorded as MANUAL pairs in the update's transaction.
        const result = await updateWithStaffSeoI18n({
            entityType: 'event',
            entityId: id as string,
            body,
            update: ({ data, ctx: txCtx }) =>
                eventService.update(actor, id as string, data as EventUpdateInput, txCtx)
        });

        if (result.error) {
            // HOS-3086: `reason` is forwarded so a refused succession link reaches
            // the panel typed (EVENT_SUCCESSION_SELF_LINK / _CYCLE / _TARGET_NOT_FOUND).
            throw new ServiceError(
                result.error.code,
                result.error.message,
                undefined,
                result.error.reason
            );
        }

        return result.data;
    }
});
