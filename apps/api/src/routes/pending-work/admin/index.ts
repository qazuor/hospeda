import { PendingWorkResponseSchema, PermissionEnum } from '@repo/schemas';
import { PendingWorkService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';

/** Reads the pending queues the operator can both see and resolve. */
export const adminPendingWorkRoutes = createAdminRoute({
    method: 'get',
    path: '/',
    summary: 'List pending work',
    description: 'Returns independently available queues allowed for the operator.',
    tags: ['Pending Work'],
    requiredPermissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
    responseSchema: PendingWorkResponseSchema,
    handler: async (c) => {
        c.header('Cache-Control', 'no-store');
        return new PendingWorkService().listForActor({ actor: getActorFromContext(c) });
    }
});
