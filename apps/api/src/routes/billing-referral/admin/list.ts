import { AdminReferralListQuerySchema, AdminReferralSchema, PermissionEnum } from '@repo/schemas';
import { listReferrals } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';
import { answerReferralAdminRejection } from './rejections';

export const adminListReferralsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List referrals',
    description: 'Lists referrals with their reward summary, filtered by status and referrer.',
    tags: ['Billing referrals'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    requestQuery: AdminReferralListQuerySchema.shape,
    responseSchema: AdminReferralSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const parsed = AdminReferralListQuerySchema.parse(query ?? {});
        try {
            const result = await listReferrals({ actor, query: parsed });
            auditLog({
                auditEvent: AuditEventType.BILLING_READ,
                actorId: actor.id,
                resourceType: 'referral',
                resourceId: 'list',
                metadata: { subjectId: null }
            });
            return {
                items: result.items.map((item) => ({
                    ...item,
                    firstChargeAt: item.firstChargeAt?.toISOString() ?? null,
                    qualifiedAt: item.qualifiedAt?.toISOString() ?? null,
                    rewardedAt: item.rewardedAt?.toISOString() ?? null,
                    voidedAt: item.voidedAt?.toISOString() ?? null,
                    createdAt: item.createdAt.toISOString(),
                    reward: item.reward
                        ? {
                              ...item.reward,
                              appliedAt: item.reward.appliedAt?.toISOString() ?? null,
                              voidedAt: item.reward.voidedAt?.toISOString() ?? null
                          }
                        : null
                })),
                pagination: getPaginationResponse(result.total, {
                    page: parsed.page,
                    pageSize: parsed.pageSize
                })
            };
        } catch (error) {
            return answerReferralAdminRejection({ error, ctx });
        }
    }
});
