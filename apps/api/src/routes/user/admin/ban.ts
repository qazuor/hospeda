/**
 * Admin ban and unban endpoints (HOS-2766 §6.10).
 *
 * The ONLY write path of `users.banned`. Banning writes the ban and deletes
 * every session of the user (web and admin) in one transaction; unbanning
 * clears the ban and never touches sessions.
 *
 * Error contract (apps/api/docs/error-contract.md), in this order:
 * 401 (no session) → 403 `FORBIDDEN` (no `USER_BLOCK`) → 400
 * `VALIDATION_ERROR` (id not a UUID, invalid body) → 404 `NOT_FOUND` (missing
 * or deleted user) → 422 `VALIDATION_ERROR` with `reason: CANNOT_BAN_SELF` →
 * 403 `FORBIDDEN` with `reason: TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` (D-10:
 * the target holds `USER_BLOCK` or `USER_BLOCK_PRIVILEGED` and the actor lacks
 * `USER_BLOCK_PRIVILEGED`) or `reason: SUBJECT_OUTRANKS_ACTOR` (HOS-4498: the target
 * holds a permission reserved to SUPER_ADMIN that the actor lacks), both read through
 * {@link readBanTargetPermissions} → 422 `VALIDATION_ERROR` with `reason: CANNOT_BAN_LAST_SUPER_ADMIN` (HOS-4437).
 *
 * Both routes live on their own path, so each one's `USER_BLOCK` gate is not
 * shared with any other method (route middlewares are per path).
 *
 * @module routes/user/admin/ban
 */

import type { UserBanResponse } from '@repo/schemas';
import {
    PermissionEnum,
    UserBanInputSchema,
    UserBanResponseSchema,
    UserIdSchema
} from '@repo/schemas';
import type { ServiceOutput, UserBanOutcome } from '@repo/service-core';
import { ServiceError, USER_BAN_FIELDS, UserService } from '@repo/service-core';
import type { Context } from 'hono';
import { setAuditChangedFields } from '../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';
import { readBanTargetPermissions } from './ban-target-permissions';
import { createTargetRuleResponse } from './target-rule-response';

const userService = new UserService({ logger: apiLogger });

/**
 * Turns a service outcome into the route answer: the data on success, without the
 * names of the changed columns (they are for the admin register), a 422
 * for the business rules, a 403 carrying the reason for the D-10
 * privileged-target rule, and the mapped status for anything else.
 */
const toRouteResult = ({
    ctx,
    result
}: {
    readonly ctx: Context;
    readonly result: ServiceOutput<UserBanOutcome>;
}) => {
    if (result.error) {
        const refused = createTargetRuleResponse({ ctx, error: result.error });
        if (refused) return refused;
        throw new ServiceError(result.error.code, result.error.message);
    }
    const { changedFields: _changedFields, ...answer } = result.data;
    return answer satisfies UserBanResponse;
};

/**
 * POST /api/v1/admin/users/{id}/ban
 *
 * Bans the user and closes every session it holds, in both apps. Idempotent:
 * banning a banned user updates reason and expiry and revokes again.
 */
export const adminBanUserRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/ban',
    successStatusCode: 200,
    summary: 'Ban user',
    description:
        'Bans a user and deletes every session it holds (web and admin) in one transaction. ' +
        'reason is required (1-500 chars); expiresAt is an optional future ISO date-time, ' +
        'absent means permanent. Refused on the actor own account (422 CANNOT_BAN_SELF). ' +
        'Requires USER_BLOCK; banning a user who holds USER_BLOCK or USER_BLOCK_PRIVILEGED ' +
        'also requires USER_BLOCK_PRIVILEGED (403 TARGET_REQUIRES_USER_BLOCK_PRIVILEGED), and a ' +
        'reserved permission of the target must be held too (403 SUBJECT_OUTRANKS_ACTOR).',
    tags: ['Users', 'Admin'],
    requiredPermissions: [PermissionEnum.USER_BLOCK],
    audit: { effectiveFields: USER_BAN_FIELDS },
    requestParams: { id: UserIdSchema },
    requestBody: UserBanInputSchema,
    responseSchema: UserBanResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const userId = params.id as string;
        const { reason, expiresAt } = UserBanInputSchema.parse(body);

        const result = await userService.banUser({
            actor,
            userId,
            reason,
            expiresAt,
            readTargetPermissions: readBanTargetPermissions
        });
        if (!result.error) {
            setAuditChangedFields(ctx, result.data.changedFields);
            auditLog({
                auditEvent: AuditEventType.USER_ADMIN_MUTATION,
                actorId: actor.id,
                targetUserId: userId,
                operation: 'ban'
            });
        }
        return toRouteResult({ ctx, result });
    }
});

/**
 * POST /api/v1/admin/users/{id}/unban
 *
 * Lifts the ban. Creates no session: the user signs in again.
 */
export const adminUnbanUserRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/unban',
    successStatusCode: 200,
    summary: 'Unban user',
    description:
        'Clears the ban of a user (banned, ban reason and expiry). Does not touch sessions. ' +
        'Requires USER_BLOCK; unbanning a user who holds USER_BLOCK or USER_BLOCK_PRIVILEGED ' +
        'also requires USER_BLOCK_PRIVILEGED (403 TARGET_REQUIRES_USER_BLOCK_PRIVILEGED), and a ' +
        'reserved permission of the target must be held too (403 SUBJECT_OUTRANKS_ACTOR).',
    tags: ['Users', 'Admin'],
    requiredPermissions: [PermissionEnum.USER_BLOCK],
    audit: { effectiveFields: USER_BAN_FIELDS },
    requestParams: { id: UserIdSchema },
    responseSchema: UserBanResponseSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const userId = params.id as string;

        const result = await userService.unbanUser({
            actor,
            userId,
            readTargetPermissions: readBanTargetPermissions
        });
        if (!result.error) {
            setAuditChangedFields(ctx, result.data.changedFields);
            auditLog({
                auditEvent: AuditEventType.USER_ADMIN_MUTATION,
                actorId: actor.id,
                targetUserId: userId,
                operation: 'unban'
            });
        }
        return toRouteResult({ ctx, result });
    }
});
