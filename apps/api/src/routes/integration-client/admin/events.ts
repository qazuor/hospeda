/**
 * Admin read of quarantined integration events (HOS-2780 spec 7.9), mounted at
 * `/api/v1/admin/integrations/events`. Needs `INTEGRATION_CLIENT_VIEW`.
 *
 * A quarantined event failed the v1 contract when it was written: it is kept for
 * inspection, never served in the feed and never pushed.
 *
 * @module routes/integration-client/admin/events
 */

import { IntegrationQuarantinedEventSchema, PermissionEnum } from '@repo/schemas';
import { listQuarantinedIntegrationEvents } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';

/** GET /quarantined: quarantined events, newest first. */
export const adminListQuarantinedIntegrationEventsRoute = createAdminListRoute({
    method: 'get',
    path: '/quarantined',
    summary: 'List quarantined integration events (admin)',
    description:
        'Paginated events quarantined because they failed the v1 contract: seq, type, occurredAt, quarantinedAt and the reason. They are never served or pushed.',
    tags: ['Integrations - Events'],
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW],
    requestQuery: {},
    responseSchema: IntegrationQuarantinedEventSchema,
    handler: async (ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query || {});
        const result = await listQuarantinedIntegrationEvents({
            actor: getActorFromContext(ctx),
            page: { page, pageSize },
            deps: { clock: { now: () => new Date() } }
        });
        return {
            items: [...result.items],
            pagination: getPaginationResponse(result.total, { page, pageSize })
        };
    }
});
