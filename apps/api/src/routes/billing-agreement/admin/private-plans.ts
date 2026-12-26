/**
 * Private plans and their editor options (HOS-2211). Thin routes: the services
 * hold every rule, and their refusals reach the standard error formatter
 * (`resolveServiceErrorOverride` answers the business ones with 422).
 */
import {
    CreatePrivatePlanRequestSchema,
    PermissionEnum,
    PrivatePlanListQuerySchema,
    PrivatePlanListResponseSchema,
    PrivatePlanOptionsQuerySchema,
    PrivatePlanOptionsResponseSchema,
    PrivatePlanWriteResponseSchema,
    PublishPrivatePlanVersionRequestSchema,
    type Vertical
} from '@repo/schemas';
import {
    createPrivatePlan,
    publishPrivatePlanVersion,
    readPrivatePlanOptions,
    readPrivatePlans
} from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor.js';
import { AuditEventType, auditLog } from '../../../utils/audit-logger.js';
import { createRouter } from '../../../utils/create-app.js';
import { createAdminRoute } from '../../../utils/route-factory.js';

const tags = ['Billing'];

/** Audits one private plan write. */
function auditPrivatePlanWrite(input: {
    readonly actorId: string;
    readonly action: 'create' | 'update';
    readonly planId: string;
    readonly planVersionId: string;
}) {
    auditLog({
        auditEvent: AuditEventType.BILLING_MUTATION,
        actorId: input.actorId,
        action: input.action,
        resourceType: 'private-plan',
        resourceId: input.planId,
        metadata: { administrativeAction: 'ACC_28', planVersionId: input.planVersionId }
    });
}

/** Lists private plans with their current version. */
export const adminListPrivatePlansRoute = createAdminRoute({
    method: 'get',
    path: '/',
    summary: 'List private plans',
    description: 'Private plans with stored values, own values, complements and live agreements.',
    tags,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestQuery: PrivatePlanListQuerySchema.shape,
    responseSchema: PrivatePlanListResponseSchema,
    handler: async (ctx: Context, _params, _body, query) =>
        readPrivatePlans({
            actor: getActorFromContext(ctx),
            vertical: query?.vertical as Vertical | undefined
        })
});

/** Lists what a private plan of a vertical can be built from. */
export const adminPrivatePlanOptionsRoute = createAdminRoute({
    method: 'get',
    path: '/options',
    summary: 'Read private plan options',
    description: 'Base plans and complement add-ons of one vertical.',
    tags,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestQuery: PrivatePlanOptionsQuerySchema.shape,
    responseSchema: PrivatePlanOptionsResponseSchema,
    handler: async (ctx: Context, _params, _body, query) =>
        readPrivatePlanOptions({
            actor: getActorFromContext(ctx),
            vertical: query?.vertical as Vertical
        })
});

/** Creates a private plan from a base version. */
export const adminCreatePrivatePlanRoute = createAdminRoute({
    method: 'post',
    path: '/',
    successStatusCode: 201,
    summary: 'Create a private plan',
    description: 'Creates a private plan and its first version from a base plan version.',
    tags,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestBody: CreatePrivatePlanRequestSchema,
    responseSchema: PrivatePlanWriteResponseSchema,
    handler: async (ctx: Context, _params, body) => {
        const actor = getActorFromContext(ctx);
        const result = await createPrivatePlan({
            actor,
            input: CreatePrivatePlanRequestSchema.parse(body)
        });
        auditPrivatePlanWrite({ actorId: actor.id, action: 'create', ...result });
        return result;
    }
});

/** Publishes a new current version of a private plan. */
export const adminPublishPrivatePlanVersionRoute = createAdminRoute({
    method: 'post',
    path: '/{planId}/versions',
    successStatusCode: 201,
    summary: 'Publish a private plan version',
    description: 'Publishes a new current version; agreements keep the version they name.',
    tags,
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { planId: z.string().uuid() },
    requestBody: PublishPrivatePlanVersionRequestSchema,
    responseSchema: PrivatePlanWriteResponseSchema,
    handler: async (ctx: Context, params, body) => {
        const actor = getActorFromContext(ctx);
        const result = await publishPrivatePlanVersion({
            actor,
            planId: params.planId as string,
            input: PublishPrivatePlanVersionRequestSchema.parse(body)
        });
        auditPrivatePlanWrite({ actorId: actor.id, action: 'update', ...result });
        return result;
    }
});

const router = createRouter();
router.route('/', adminListPrivatePlansRoute);
router.route('/', adminPrivatePlanOptionsRoute);
router.route('/', adminCreatePrivatePlanRoute);
router.route('/', adminPublishPrivatePlanVersionRoute);

export { router as adminPrivatePlanRoutes };
