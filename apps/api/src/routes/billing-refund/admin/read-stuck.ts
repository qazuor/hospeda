import { PermissionEnum, StuckRefundParamsSchema, StuckRefundSchema } from '@repo/schemas';
import { readStuckRefund } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { toStuckRefundResponse } from './stuck-refund-response';

/**
 * GET /api/v1/admin/billing-refunds/stuck/{refundId} — one stuck refund by its id (HOS-4608), with
 * the row `GET /stuck` gives for it: whoever operates a refund by id sees whose it is before
 * confirming. Read-only, with the permission of that list.
 */
export const adminReadStuckRefundRoute = createAdminRoute({
    method: 'get',
    path: '/stuck/{refundId}',
    summary: 'Read one refund stuck on a provider call (HOS-4608)',
    description:
        'Returns a CONFIRMED refund with a provider call that was accepted or never answered, with whose payment it returns. Answers 404 when the refund does not exist and 409 REFUND_NOT_STUCK when it is not stuck.',
    tags: ['Billing refunds', 'Admin'],
    requiredPermissions: [PermissionEnum.BILLING_REFUND],
    requestParams: StuckRefundParamsSchema.shape,
    responseSchema: StuckRefundSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const refund = await readStuckRefund({
            refundId: String(params.refundId),
            now: getClock().clock.now()
        });
        const actor = getActorFromContext(ctx);
        auditLog({
            auditEvent: AuditEventType.BILLING_READ,
            actorId: actor.id,
            resourceType: 'refund',
            resourceId: refund.refundId,
            metadata: { subjectId: null }
        });
        return toStuckRefundResponse(refund);
    }
});
