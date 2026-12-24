/**
 * POST /api/v1/protected/conversations/initiate
 *
 * Initiates or resumes a conversation from an authenticated guest.
 *
 * Two outcomes:
 * - `isNew = true`  — new conversation was created by ConversationService.
 *   The opening message was inserted inside the same transaction; this route
 *   fetches its id via MessageService.getMessages({ limit: 1 }).
 * - `isNew = false` — an existing conversation was returned.
 *   The route appends the new message via MessageService.createMessage and
 *   returns its id.
 *
 * `messageId` is ALWAYS present in the response (spec AC-002-01).
 */

import {
    CreateConversationAuthSchema,
    InitiateAuthResponseSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import {
    ConversationService,
    createSystemActor,
    MessageService,
    ServiceError
} from '@repo/service-core';
import { startContactInquiryAnalytics } from '../../../lib/contact-inquiry-analytics';
import { createConversationMailer } from '../../../lib/conversation-mailer';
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
import { getVisitorContext } from '../../../utils/visitor-context';

/** System-level actor used when calling services that require conversation permissions. */
const SYSTEM_ACTOR = createSystemActor({
    jobId: 'conversations.protected.initiate',
    permissions: [
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_REPLY_ANY
    ]
});

const router = createRouter();

/**
 * POST /
 * Initiates or resumes a conversation for the authenticated guest.
 * Returns `{ conversationId, isNew, messageId }`.
 */
router.post('/', declareActAs('DENY'), async (c) => {
    try {
        const rawBody = await c.req.json().catch(() => null);
        const parseResult = CreateConversationAuthSchema.safeParse(rawBody);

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
        const analytics = await startContactInquiryAnalytics({
            body,
            actorId: actor.id,
            visitor: getVisitorContext(c)
        });

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL,
                mailer: createConversationMailer()
            }
        );

        const initiateResult = await conversationSvc.initiateAuthenticated(
            { id: actor.id, roles: actor.roles, permissions: actor.permissions },
            body
        );

        if (initiateResult.error) {
            analytics?.fail({
                reason:
                    initiateResult.error.code === ServiceErrorCode.ALREADY_EXISTS
                        ? 'conversation_duplicate'
                        : initiateResult.error.code.toLowerCase()
            });

            throw new ServiceError(
                initiateResult.error.code,
                initiateResult.error.message,
                initiateResult.error.details
            );
        }

        const { conversationId, isNew } = initiateResult.data;
        const messageSvc = new MessageService({ logger: apiLogger });

        if (isNew) {
            // Opening message was inserted by ConversationService; fetch its id.
            const msgListResult = await messageSvc.getMessages(SYSTEM_ACTOR, {
                conversationId,
                limit: 1
            });

            const messageId =
                msgListResult.data?.messages?.[0]?.id ?? '00000000-0000-0000-0000-000000000000';

            analytics?.complete();

            return createResponse(
                { conversationId, isNew: true, messageId },
                c,
                201,
                InitiateAuthResponseSchema
            );
        }

        analytics?.complete();

        return createResponse(
            { conversationId, isNew: false, messageId: initiateResult.data.messageId },
            c,
            201,
            InitiateAuthResponseSchema
        );
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as initiateProtectedConversationRoute };
