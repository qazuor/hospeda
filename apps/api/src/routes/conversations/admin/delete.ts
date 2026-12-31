/**
 * DELETE /api/v1/admin/conversations/:id
 *
 * Soft-deletes a conversation with a 4-step cascade:
 * 1. conversations.deleted_at = now()
 * 2. messages.deleted_at = now()
 * 3. Access tokens revoked
 * 4. Notification schedules cancelled
 *
 * Requires CONVERSATION_DELETE_ANY — no self-service delete in MVP.
 */

import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { ConversationService } from '@repo/service-core';
import { adminMutationAudit } from '../../../middlewares/admin-mutation-audit';
import { requireConversationPermission } from '../../../middlewares/require-conversation-permission.middleware';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { createErrorResponse, handleRouteError } from '../../../utils/response-helpers';

import { conversationWriteError } from '../write-error';

const router = createRouter();

const requireDeletePermission = requireConversationPermission({
    anyOf: [PermissionEnum.CONVERSATION_DELETE_ANY],
    message: 'Permission denied: CONVERSATION_DELETE_ANY required to delete conversations'
});

/**
 * DELETE /:id
 * Soft-deletes a conversation with full cascade.
 * Returns 204 No Content on success.
 */
router.delete('/:id', requireDeletePermission, adminMutationAudit(), async (c) => {
    try {
        const conversationId = c.req.param('id');

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        const result = await conversationSvc.softDelete(getActorFromContext(c), { conversationId });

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
            return conversationWriteError(result.error, c);
        }

        return c.body(null, 204);
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as deleteAdminConversationRoute };
