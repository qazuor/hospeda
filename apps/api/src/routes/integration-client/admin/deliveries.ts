/**
 * Admin routes of outbound integration deliveries (HOS-2780 spec 7.9), mounted at
 * `/api/v1/admin/integrations/deliveries`. The list needs `INTEGRATION_CLIENT_VIEW`;
 * the requeue needs `INTEGRATION_CLIENT_MANAGE` and writes an audit record.
 *
 * Pagination is `page` + `pageSize`: `createAdminListRoute` rejects any query
 * parameter it does not know. No response carries a client credential (AC-21).
 *
 * @module routes/integration-client/admin/deliveries
 */

import {
    IntegrationDeliveryAdminItemSchema,
    IntegrationDeliveryStatusSchema,
    PermissionEnum,
    RequeueIntegrationDeliveriesInputSchema,
    RequeueIntegrationDeliveriesResultSchema
} from '@repo/schemas';
import { listIntegrationDeliveries, requeueIntegrationDeliveries } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { auditIntegrationAdminMutation } from './clients';

const TAGS = ['Integrations - Deliveries'];

const clock = { now: () => new Date() };

/** GET /: deliveries, newest first, filtered by client and state. */
export const adminListIntegrationDeliveriesRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List integration deliveries (admin)',
    description:
        'Paginated push deliveries, newest first, filterable by client and state: client, event seq and type, state, attempts, last HTTP status, last error and next attempt.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW],
    requestQuery: {
        clientId: z.string().uuid().optional(),
        status: IntegrationDeliveryStatusSchema.optional()
    },
    responseSchema: IntegrationDeliveryAdminItemSchema,
    handler: async (ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query || {});
        const filter = (query ?? {}) as {
            readonly clientId?: string;
            readonly status?: z.infer<typeof IntegrationDeliveryStatusSchema>;
        };
        const result = await listIntegrationDeliveries({
            actor: getActorFromContext(ctx),
            filter: {
                ...(filter.clientId ? { clientId: filter.clientId } : {}),
                ...(filter.status ? { status: filter.status } : {})
            },
            page: { page, pageSize },
            deps: { clock }
        });
        return {
            items: [...result.items],
            pagination: getPaginationResponse(result.total, { page, pageSize })
        };
    }
});

/** POST /requeue: failed/dead deliveries back to pending, with a new 7-day window. */
export const adminRequeueIntegrationDeliveriesRoute = createAdminRoute({
    method: 'post',
    path: '/requeue',
    summary: 'Requeue integration deliveries (admin)',
    description:
        'Puts `failed` and `dead` deliveries back to `pending`, due now, with attempts reset and a new 7-day window: by `ids`, or every one of `clientId` in `status`. Delivered, pending and in-flight deliveries are left alone.',
    tags: TAGS,
    requiredPermissions: [PermissionEnum.INTEGRATION_CLIENT_MANAGE],
    requestBody: RequeueIntegrationDeliveriesInputSchema,
    successStatusCode: 200,
    responseSchema: RequeueIntegrationDeliveriesResultSchema,
    handler: async (ctx, _params, body) => {
        const actor = getActorFromContext(ctx);
        const input = RequeueIntegrationDeliveriesInputSchema.parse(body);
        const result = await requeueIntegrationDeliveries({
            actor,
            input,
            deps: { clock }
        });
        auditIntegrationAdminMutation({
            ctx,
            actor,
            statusCode: 200,
            target:
                'ids' in input
                    ? { deliveryIds: input.ids }
                    : { clientId: input.clientId, deliveryStatus: input.status },
            fieldNames: Object.keys(input)
        });
        return result;
    }
});
