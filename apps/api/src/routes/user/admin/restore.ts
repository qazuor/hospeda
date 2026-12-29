/**
 * Admin restore user endpoint.
 *
 * Restoring follows the same target rule as banning and deleting (HOS-4437). Error
 * contract, in order: 401 → 403 `FORBIDDEN` (no `USER_RESTORE`) → 400 (id not a UUID)
 * → 404 (missing) → 403 `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` or `SUBJECT_OUTRANKS_ACTOR`
 * → 409 `ACCOUNT_CLOSED` (HOS-4501).
 */
import { PermissionEnum, UserAdminSchema, UserIdSchema } from '@repo/schemas';
import { ServiceError, UserService } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';
import { readBanTargetPermissions } from './ban-target-permissions';
import { createTargetRuleResponse } from './target-rule-response';

const userService = new UserService({ logger: apiLogger });

/**
 * POST /api/v1/admin/users/:id/restore
 * Restore user - Admin endpoint
 */
export const adminRestoreUserRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/restore',
    summary: 'Restore user',
    description:
        'Restores a soft-deleted user. Requires USER_RESTORE; restoring a user who holds ' +
        'USER_BLOCK or USER_BLOCK_PRIVILEGED also requires USER_BLOCK_PRIVILEGED (403 ' +
        'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED), and a reserved permission of the target must be ' +
        'held too (403 SUBJECT_OUTRANKS_ACTOR). A closed account is refused (409 ACCOUNT_CLOSED).',
    tags: ['Users'],
    requiredPermissions: [PermissionEnum.USER_RESTORE],
    requestParams: { id: UserIdSchema },
    responseSchema: UserAdminSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;

        const restoreResult = await userService.restoreAccount({
            actor,
            userId: id,
            readTargetPermissions: readBanTargetPermissions
        });

        if (restoreResult.error) {
            const refused = createTargetRuleResponse({ ctx, error: restoreResult.error });
            if (refused) return refused;
            throw new ServiceError(restoreResult.error.code, restoreResult.error.message);
        }

        // Audit log: admin restored a soft-deleted user account
        auditLog({
            auditEvent: AuditEventType.USER_ADMIN_MUTATION,
            actorId: actor.id,
            targetUserId: id,
            operation: 'restore'
        });

        const fetchResult = await userService.getById(actor, id);

        if (fetchResult.error) {
            throw new ServiceError(fetchResult.error.code, fetchResult.error.message);
        }

        return fetchResult.data;
    }
});
