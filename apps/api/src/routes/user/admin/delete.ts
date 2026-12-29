/**
 * Admin delete (soft) user endpoint.
 *
 * Deleting follows the same rule as banning (HOS-4437). Error contract, in order:
 * 401 → 403 `FORBIDDEN` (no `USER_DELETE`) → 400 (id not a UUID) → 404 (missing or
 * already deleted) → 422 `CANNOT_DELETE_SELF` → 403
 * `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` or `SUBJECT_OUTRANKS_ACTOR` → 422 `CANNOT_DELETE_LAST_SUPER_ADMIN`.
 */
import { DeleteResultSchema, PermissionEnum, UserIdSchema } from '@repo/schemas';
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
 * DELETE /api/v1/admin/users/:id
 * Soft delete user - Admin endpoint
 */
export const adminDeleteUserRoute = createAdminRoute({
    method: 'delete',
    path: '/{id}',
    summary: 'Soft delete user (admin)',
    description:
        'Soft deletes a user. Requires USER_DELETE; deleting a user who holds USER_BLOCK or ' +
        'USER_BLOCK_PRIVILEGED also requires USER_BLOCK_PRIVILEGED (403 ' +
        'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED), and a reserved permission of the target must be ' +
        'held too (403 SUBJECT_OUTRANKS_ACTOR). Refused on the actor own account (422 ' +
        'CANNOT_DELETE_SELF) and on the last active SUPER_ADMIN (422 ' +
        'CANNOT_DELETE_LAST_SUPER_ADMIN).',
    tags: ['Users'],
    requiredPermissions: [PermissionEnum.USER_DELETE],
    requestParams: {
        id: UserIdSchema
    },
    responseSchema: DeleteResultSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const { id } = params;

        const result = await userService.softDeleteAccount({
            actor,
            userId: id as string,
            readTargetPermissions: readBanTargetPermissions
        });

        if (result.error) {
            const refused = createTargetRuleResponse({ ctx, error: result.error });
            if (refused) return refused;
            throw new ServiceError(result.error.code, result.error.message);
        }

        // Audit log: PII-critical operation - soft delete of a user
        auditLog({
            auditEvent: AuditEventType.USER_ADMIN_MUTATION,
            actorId: actor.id,
            targetUserId: id as string,
            operation: 'soft_delete'
        });

        return {
            deleted: result.data?.count > 0,
            id
        };
    }
});
