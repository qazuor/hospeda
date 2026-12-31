/**
 * POST /api/v1/protected/conversations/:id/messages
 *
 * Appends a new message to an existing conversation from the authenticated guest.
 * Returns 404 (not 403) when the conversation belongs to a different user
 * (anti-enumeration pattern).
 */

import { ConversationModel } from '@repo/db';
import {
    CreateMessageSchema,
    MessageSchema,
    MessageSenderTypeEnum,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ConversationService, createSystemActor, MessageService } from '@repo/service-core';
import { z } from 'zod';
import { declareActAs } from '../../../middlewares/act-as-class';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import {
    createErrorResponse,
    createResponse,
    handleRouteError
} from '../../../utils/response-helpers';

/** System-level actor with message write permissions. */
const SYSTEM_ACTOR = createSystemActor({
    jobId: 'conversations.protected.reply',
    permissions: [
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_REPLY_ANY
    ]
});

const conversationModel = new ConversationModel();

const router = createRouter();

/**
 * POST /:id/messages
 * Appends a guest message to an existing conversation.
 * Returns the created message row.
 */
router.post('/:id/messages', declareActAs('DENY'), async (c) => {
    try {
        const conversationId = c.req.param('id');
        const rawBody = await c.req.json().catch(() => null);
        const parseResult = CreateMessageSchema.safeParse(rawBody);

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
        const actor = getActorFromContext(c);

        // SECURITY (write-IDOR): ownership is checked BEFORE getThread, which stamps the read
        // receipt and cancels the pending notification of the guest. Same gate as the thread
        // route: a foreign and a missing conversation both answer 404, with no side effect.
        // An id that is not a UUID never reaches the database, which would refuse it with an error.
        // An inquiry that a merge of listings joined to another (HOS-55) is answered in the one
        // that has its messages: that one is checked, and the services follow it the same way.
        const existing = z.string().uuid().safeParse(conversationId).success
            ? ((await conversationModel.findById(conversationId)) ??
              (await conversationModel.findMergedInto(conversationId)))
            : null;
        if (!existing || existing.userId !== actor.id) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: 'Conversation not found',
                    reason: 'CONVERSATION_NOT_FOUND'
                },
                c,
                404
            );
        }

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        // Replying counts as having read the conversation.
        const read = await conversationSvc.getThread(
            SYSTEM_ACTOR,
            { conversationId, actorSide: 'GUEST', limit: 1 },
            []
        );

        if (read.error) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: 'Conversation not found',
                    reason: 'CONVERSATION_NOT_FOUND'
                },
                c,
                404
            );
        }

        const messageSvc = new MessageService({ logger: apiLogger });
        const msgResult = await messageSvc.createMessage(SYSTEM_ACTOR, {
            conversationId,
            senderType: MessageSenderTypeEnum.GUEST,
            body: body.body,
            userId: actor.id
        });

        if (msgResult.error) {
            // Content moderation errors map to 422 Unprocessable Entity
            const status = msgResult.error.code === ServiceErrorCode.VALIDATION_ERROR ? 422 : 400;
            return createErrorResponse(
                {
                    code: msgResult.error.code,
                    message: msgResult.error.message
                },
                c,
                status
            );
        }

        return createResponse(msgResult.data, c, 201, MessageSchema);
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as replyProtectedConversationRoute };
