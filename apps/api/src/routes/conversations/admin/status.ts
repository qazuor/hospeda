/**
 * PATCH /api/v1/admin/conversations/:id/status
 *
 * Changes the lifecycle status of a conversation.
 * Permission requirements depend on the target status:
 * - CLOSED or OPEN (non-blocked): CONVERSATION_UPDATE_STATUS_OWN or _ANY
 * - BLOCKED:                      CONVERSATION_BLOCK_OWN or _ANY
 *
 * No permission takes a conversation out of BLOCKED: the service allows no transition from it,
 * and the answer is a 400.
 *
 * Passes `ownerAccommodationIds` to the service for the OWN scope check.
 * Actors with _ANY permissions bypass the accommodation scope check.
 */

import { listOwnedConversationListingIds } from '@repo/db';
import {
    ConversationSchema,
    ConversationStatusEnum,
    PermissionEnum,
    ServiceErrorCode,
    UpdateConversationStatusSchema
} from '@repo/schemas';
import { ConversationService } from '@repo/service-core';
import type { Context } from 'hono';
import { adminMutationAudit } from '../../../middlewares/admin-mutation-audit';
import { requireConversationPermission } from '../../../middlewares/require-conversation-permission.middleware';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import {
    createErrorResponse,
    createResponse,
    handleRouteError
} from '../../../utils/response-helpers';

const router = createRouter();

const BLOCK_PERMISSION_MESSAGE =
    'Permission denied: block permission required to set BLOCKED status';
const UPDATE_PERMISSION_MESSAGE =
    'Permission denied: conversation update-status permission required';

const BLOCK_PERMISSIONS = [
    PermissionEnum.CONVERSATION_BLOCK_OWN,
    PermissionEnum.CONVERSATION_BLOCK_ANY
] as const;
const UPDATE_PERMISSIONS = [
    PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN,
    PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY
] as const;

/** The status the body asks for, or `undefined` when the body is not valid. */
const readTargetStatus = async (c: Context): Promise<ConversationStatusEnum | undefined> =>
    UpdateConversationStatusSchema.safeParse(await c.req.json().catch(() => null)).data?.status;

/**
 * Asks for the permission the requested status needs, before the audit writes its intent. An
 * invalid body names no status, so any of the four goes on to the 400 of the handler.
 */
const requireStatusPermission = requireConversationPermission({
    anyOf: async (c) => {
        const status = await readTargetStatus(c);
        if (status === undefined) return [...BLOCK_PERMISSIONS, ...UPDATE_PERMISSIONS];
        return status === ConversationStatusEnum.BLOCKED ? BLOCK_PERMISSIONS : UPDATE_PERMISSIONS;
    },
    message: async (c) =>
        (await readTargetStatus(c)) === ConversationStatusEnum.BLOCKED
            ? BLOCK_PERMISSION_MESSAGE
            : UPDATE_PERMISSION_MESSAGE
});
const auditStatus = adminMutationAudit({ requestBody: UpdateConversationStatusSchema });

/**
 * PATCH /:id/status
 * Transitions a conversation to the requested status.
 * Returns the updated conversation row.
 */
router.patch('/:id/status', requireStatusPermission, auditStatus, async (c) => {
    try {
        const conversationId = c.req.param('id');
        const actor = getActorFromContext(c);

        const rawBody = await c.req.json().catch(() => null);
        const parseResult = UpdateConversationStatusSchema.safeParse(rawBody);

        if (!parseResult.success) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'Invalid request body',
                    details: parseResult.error.issues.map((issue) => ({
                        field: issue.path.join('.'),
                        message: issue.message
                    }))
                },
                c,
                400
            );
        }

        const body = parseResult.data;
        const targetStatus = body.status;

        // Resolve ownerAccommodationIds for service-layer scope check.
        // Actors with ANY permission pass empty array (bypass scope check).
        let ownerAccommodationIds: string[] = [];

        const hasAnyPermission =
            actor.permissions.includes(PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY) ||
            actor.permissions.includes(PermissionEnum.CONVERSATION_BLOCK_ANY);
        if (!hasAnyPermission) {
            // HOS-2186: every vertical's listings, not only accommodations.
            ownerAccommodationIds = await listOwnedConversationListingIds({ ownerId: actor.id });
        }

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        const result = await conversationSvc.updateStatus(
            actor,
            {
                conversationId,
                status: targetStatus,
                blockReason: body.blockReason
            },
            ownerAccommodationIds
        );

        if (result.error) {
            if (result.error.code === ServiceErrorCode.NOT_FOUND) {
                return createErrorResponse(
                    {
                        code: result.error.code,
                        message: 'Conversation not found',
                        reason: 'CONVERSATION_NOT_FOUND'
                    },
                    c,
                    404
                );
            }
            return createErrorResponse(
                {
                    code: result.error.code,
                    message: result.error.message
                },
                c,
                400
            );
        }

        return createResponse(result.data, c, 200, ConversationSchema);
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as statusAdminConversationRoute };
