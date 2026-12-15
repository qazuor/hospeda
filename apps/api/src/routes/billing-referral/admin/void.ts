import {
    AdminReferralParamsSchema,
    AdminReferralRewardParamsSchema,
    AdminReferralRewardVoidRequestSchema,
    AdminReferralRewardVoidResponseSchema,
    AdminReferralVoidRequestSchema,
    AdminReferralVoidResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { voidReferral, voidReferralReward } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { answerReferralAdminRejection } from './rejections';

export const adminVoidReferralRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/void',
    summary: 'Void a referral',
    description:
        'Voids a referral that is signed up, qualifying or qualified. The note is required and goes to the audit log.',
    tags: ['Billing referrals'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    requestParams: AdminReferralParamsSchema.shape,
    requestBody: AdminReferralVoidRequestSchema,
    responseSchema: AdminReferralVoidResponseSchema,
    successStatusCode: 200,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const { id } = AdminReferralParamsSchema.parse(params);
        const { reason } = AdminReferralVoidRequestSchema.parse(body);
        const actor = getActorFromContext(ctx);
        try {
            const result = await voidReferral(
                { actor, referralId: id },
                { clock: getClock().clock }
            );
            auditLog({
                auditEvent: AuditEventType.BILLING_MUTATION,
                actorId: actor.id,
                action: 'update',
                resourceType: 'referral',
                resourceId: result.referralId,
                metadata: { operation: 'void', note: reason, rewardVoided: result.rewardVoided }
            });
            return { ...result, voidedAt: result.voidedAt.toISOString() };
        } catch (error) {
            return answerReferralAdminRejection({ error, ctx });
        }
    }
});

export const adminVoidReferralRewardRoute = createAdminRoute({
    method: 'post',
    path: '/rewards/{id}/void',
    summary: 'Void a referral reward',
    description:
        'Voids a reward that is still pending application. An applied reward cannot be voided.',
    tags: ['Billing referrals'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    requestParams: AdminReferralRewardParamsSchema.shape,
    requestBody: AdminReferralRewardVoidRequestSchema,
    responseSchema: AdminReferralRewardVoidResponseSchema,
    successStatusCode: 200,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const { id } = AdminReferralRewardParamsSchema.parse(params);
        const { reason } = AdminReferralRewardVoidRequestSchema.parse(body ?? {});
        const actor = getActorFromContext(ctx);
        try {
            const result = await voidReferralReward(
                { actor, rewardId: id },
                { clock: getClock().clock }
            );
            auditLog({
                auditEvent: AuditEventType.BILLING_MUTATION,
                actorId: actor.id,
                action: 'update',
                resourceType: 'referral_reward',
                resourceId: result.rewardId,
                metadata: { operation: 'void', note: reason ?? null, referralId: result.referralId }
            });
            return { ...result, voidedAt: result.voidedAt.toISOString() };
        } catch (error) {
            return answerReferralAdminRejection({ error, ctx });
        }
    }
});
