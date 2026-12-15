import {
    AdminReferralProgramSchema,
    AdminReferralProgramUpdateSchema,
    PermissionEnum,
    type ReferralProgram
} from '@repo/schemas';
import { getReferralProgram, updateReferralProgram } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';
import { answerReferralAdminRejection } from './rejections';

function toProgramResponse(program: ReferralProgram) {
    const { id: _id, ...values } = program;
    return { ...values, updatedAt: program.updatedAt.toISOString() };
}

export const adminGetReferralProgramRoute = createAdminRoute({
    method: 'get',
    path: '/program',
    summary: 'Get the referral program values',
    description: 'Returns the singleton referral program configuration.',
    tags: ['Billing referrals'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    responseSchema: AdminReferralProgramSchema,
    handler: async (ctx: Context) => {
        const actor = getActorFromContext(ctx);
        try {
            return toProgramResponse(await getReferralProgram({ actor }));
        } catch (error) {
            return answerReferralAdminRejection({ error, ctx });
        }
    }
});

export const adminUpdateReferralProgramRoute = createAdminRoute({
    method: 'patch',
    path: '/program',
    summary: 'Update the referral program values',
    description:
        'Changes one or more program values and records the editing admin. The body carries expectedUpdatedAt; a stale one answers 409.',
    tags: ['Billing referrals'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    requestBody: AdminReferralProgramUpdateSchema,
    responseSchema: AdminReferralProgramSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const { expectedUpdatedAt, ...values } = AdminReferralProgramUpdateSchema.parse(body);
        const actor = getActorFromContext(ctx);
        try {
            const result = await updateReferralProgram(
                { actor, values, expectedUpdatedAt: new Date(expectedUpdatedAt) },
                { clock: getClock().clock }
            );
            auditLog({
                auditEvent: AuditEventType.BILLING_MUTATION,
                actorId: actor.id,
                action: 'update',
                resourceType: 'referral_program',
                resourceId: '1',
                metadata: { operation: 'update-program', changedKeys: Object.keys(values) }
            });
            return toProgramResponse(result);
        } catch (error) {
            return answerReferralAdminRejection({ error, ctx });
        }
    }
});
