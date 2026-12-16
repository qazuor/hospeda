/**
 * Operator actions on a stuck referral reward (HOS-3105): "mark applied" and
 * "retry", both with a required reason that goes to the audit log together
 * with the operator and the stuck claim the action settled.
 *
 * @module billing-referral-admin-stuck
 */
import {
    AdminReferralRewardParamsSchema,
    AdminReferralRewardResolveRequestSchema,
    AdminReferralRewardResolveResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { markStuckReferralRewardApplied, retryStuckReferralReward } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { answerReferralAdminRejection } from './rejections';

type StuckOperation = 'mark-applied' | 'retry';

const ACTIONS = {
    'mark-applied': markStuckReferralRewardApplied,
    retry: retryStuckReferralReward
} as const;

function stuckRewardRoute(input: {
    readonly operation: StuckOperation;
    readonly summary: string;
    readonly description: string;
}) {
    return createAdminRoute({
        method: 'post',
        path: `/rewards/{id}/${input.operation}`,
        summary: input.summary,
        description: input.description,
        tags: ['Billing referrals'],
        requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
        requestParams: AdminReferralRewardParamsSchema.shape,
        requestBody: AdminReferralRewardResolveRequestSchema,
        responseSchema: AdminReferralRewardResolveResponseSchema,
        successStatusCode: 200,
        handler: async (
            ctx: Context,
            params: Record<string, unknown>,
            body: Record<string, unknown>
        ) => {
            const { id } = AdminReferralRewardParamsSchema.parse(params);
            const { reason } = AdminReferralRewardResolveRequestSchema.parse(body);
            const actor = getActorFromContext(ctx);
            try {
                const result = await ACTIONS[input.operation](
                    { actor, rewardId: id },
                    { clock: getClock().clock }
                );
                auditLog({
                    auditEvent: AuditEventType.BILLING_MUTATION,
                    actorId: actor.id,
                    action: 'update',
                    resourceType: 'referral_reward',
                    resourceId: result.rewardId,
                    metadata: {
                        operation: input.operation,
                        note: reason,
                        referralId: result.referralId,
                        previousClaim: result.previousClaim,
                        status: result.status,
                        courtesyGrantId: result.courtesyGrantId
                    }
                });
                return {
                    rewardId: result.rewardId,
                    referralId: result.referralId,
                    status: result.status,
                    kind: result.kind,
                    resolvedAt: result.resolvedAt.toISOString(),
                    resolvedBy: result.resolvedBy
                };
            } catch (error) {
                return answerReferralAdminRejection({ error, ctx });
            }
        }
    });
}

/** Marks a stuck reward applied after the operator verified the provider. */
export const adminMarkStuckReferralRewardAppliedRoute = stuckRewardRoute({
    operation: 'mark-applied',
    summary: 'Mark a stuck referral reward applied',
    description:
        'For a reward stuck in flight whose courtesy or trial extension the operator verified. The reward becomes applied and the reward mail is sent if it was not. The reason is required and goes to the audit log.'
});

/** Releases a stuck reward for the sweep when nothing was applied. */
export const adminRetryStuckReferralRewardRoute = stuckRewardRoute({
    operation: 'retry',
    summary: 'Retry a stuck referral reward',
    description:
        'Clears the stuck claim so the sweep applies the reward again. Refused when the provider effect is unknown: verify it and mark the reward applied instead. The reason is required and goes to the audit log.'
});
