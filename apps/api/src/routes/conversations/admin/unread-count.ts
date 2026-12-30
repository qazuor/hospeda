/**
 * GET /api/v1/admin/conversations/unread-count
 *
 * Returns the number of conversations with unread OWNER-side activity, for the
 * admin inbox badge. An actor with CONVERSATION_VIEW_ALL counts every
 * conversation of the platform, the same set the inbox lists with its `all`
 * scope (HOS-4518). A CONVERSATION_VIEW_OWN-only actor counts its own listings
 * in every vertical, like the owner badge: deleted and purged listings are left
 * out there, while the inbox's `own` scope still lists them.
 */

import { PermissionEnum, ServiceErrorCode, UnreadCountResponseSchema } from '@repo/schemas';
import { ConversationService, createSystemActor } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import {
    createErrorResponse,
    createResponse,
    handleRouteError
} from '../../../utils/response-helpers';

/** System-level actor used for service permission checks. */
const SYSTEM_ACTOR = createSystemActor({
    jobId: 'conversations.admin.unread-count',
    permissions: [
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_VIEW_ALL
    ]
});

const router = createRouter();

/**
 * GET /unread-count
 * Returns `{ count: number }` for the admin inbox badge.
 */
router.get('/unread-count', async (c) => {
    try {
        const actor = getActorFromContext(c);

        const hasViewOwn = actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN);
        const hasViewAll = actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_ALL);

        if (!hasViewOwn && !hasViewAll) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Permission denied: conversation view permission required'
                },
                c,
                403
            );
        }

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        const result = await conversationSvc.getUnreadCount(SYSTEM_ACTOR, {
            actorId: actor.id,
            actorSide: 'OWNER',
            // HOS-4518: without a scope the service answered 0 for everyone.
            // VIEW_ALL wins: staff also holds VIEW_OWN and owns no listing.
            ...(hasViewAll ? { allConversations: true } : { allVerticals: true })
        });

        if (result.error) {
            // A refused input is the caller's; anything else is ours (error contract:
            // a 4xx is never INTERNAL_ERROR).
            const status =
                result.error.code === ServiceErrorCode.VALIDATION_ERROR
                    ? 400
                    : result.error.code === ServiceErrorCode.FORBIDDEN
                      ? 403
                      : 500;
            return createErrorResponse(
                {
                    code: result.error.code,
                    message: result.error.message
                },
                c,
                status
            );
        }

        return createResponse(result.data, c, 200, UnreadCountResponseSchema);
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as unreadCountAdminConversationRoute };
