/**
 * Admin internal-account endpoint (HOS-3026).
 *
 * The ONLY write path of `users.is_internal_account`: marks or unmarks a test
 * account the team uses for smokes in production. While marked, nothing the
 * account owns reaches the outbound integrations (capture trigger and backfill),
 * and the admin aggregate metrics leave it out. Marking sends nothing new to the
 * integrations, not even an `account.closed`.
 *
 * One PUT carries the desired state (`{ internal }`) rather than a POST/DELETE
 * pair: route middlewares are per path and method-agnostic, so a pair here would
 * share one gate anyway (same reasoning as `PUT /:id/trusted-editor`).
 *
 * Error contract (apps/api/docs/error-contract.md), in this order:
 * 401 (no session) → 403 `FORBIDDEN` (no `MANAGE_USERS`) → 400
 * `VALIDATION_ERROR` (id not a UUID, invalid body) → 404 `NOT_FOUND` (missing or
 * deleted user) → 403 `FORBIDDEN` with `reason: TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` or
 * `SUBJECT_OUTRANKS_ACTOR` (HOS-4498: the account of somebody else is privileged).
 *
 * @module routes/user/admin/internal-account
 */

import {
    PermissionEnum,
    UserIdSchema,
    UserInternalAccountInputSchema,
    UserInternalAccountResponseSchema
} from '@repo/schemas';
import { ServiceError, UserService } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { AuditEventType, auditLog } from '../../../utils/audit-logger';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';
import { readBanTargetPermissions } from './ban-target-permissions';
import { createTargetRuleResponse } from './target-rule-response';

const userService = new UserService({
    logger: apiLogger,
    readTargetPermissions: readBanTargetPermissions
});

/**
 * PUT /api/v1/admin/users/{id}/internal-account
 *
 * Sets the internal-account flag to `internal`. Idempotent: setting the state the
 * account already has changes nothing and writes no audit entry.
 *
 * Unmarking does NOT resend what was skipped while the account was marked; later
 * facts may reach the CRM as updates of entities it never saw created. Recovery
 * is an explicit integration backfill restricted to that account's rows.
 */
export const adminSetInternalAccountRoute = createAdminRoute({
    method: 'put',
    path: '/{id}/internal-account',
    successStatusCode: 200,
    summary: 'Mark or unmark an internal test account',
    description:
        'Sets users.is_internal_account to the requested state and records who set it and ' +
        'when. An internal account publishes nothing to the outbound integrations and is ' +
        'left out of admin aggregate metrics. Marking sends nothing new to the integrations. ' +
        'Requires MANAGE_USERS; a privileged account of somebody else is refused (403 ' +
        'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED or SUBJECT_OUTRANKS_ACTOR).',
    tags: ['Users', 'Admin'],
    requiredPermissions: [PermissionEnum.MANAGE_USERS],
    requestParams: { id: UserIdSchema },
    requestBody: UserInternalAccountInputSchema,
    responseSchema: UserInternalAccountResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const userId = params.id as string;
        const { internal } = UserInternalAccountInputSchema.parse(body);

        const result = await userService.setInternalAccount({ actor, userId, internal });
        if (result.error) {
            const refused = createTargetRuleResponse({ ctx, error: result.error });
            if (refused) return refused;
            throw new ServiceError(result.error.code, result.error.message);
        }
        // A no-op (the account already had that state) is not a mutation: no audit entry.
        if (result.data.changed) {
            auditLog({
                auditEvent: AuditEventType.USER_ADMIN_MUTATION,
                actorId: actor.id,
                targetUserId: userId,
                operation: internal ? 'mark_internal' : 'unmark_internal'
            });
        }
        return result.data;
    }
});
