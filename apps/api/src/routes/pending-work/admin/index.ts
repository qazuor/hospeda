import { PendingWorkResponseSchema, PermissionEnum } from '@repo/schemas';
import { PendingWorkService, pendingQueueRegistryWithCron } from '@repo/service-core';
import { cronJobs } from '../../../cron/registry';
import { sentryIssuesPendingQueue } from '../../../lib/sentry-issues-pending.source';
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
        const providers = pendingQueueRegistryWithCron(cronJobs.map(({ name }) => name));
        return new PendingWorkService({
            providers,
            extraProviders: [sentryIssuesPendingQueue]
        }).listForActor({
            actor: getActorFromContext(c)
        });
    }
});
