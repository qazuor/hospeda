/**
 * DELETE /api/v1/protected/whatsapp-assistant/link
 *
 * Unlinks the actor's WhatsApp number: sets `revoked_at` on the active link
 * (the row is kept as history) so the assistant stops answering that number
 * as the user and both the user and the number are free to link again (spec
 * 6.4 step 5, AC-5). 204 on success.
 *
 * With no active link it answers 404 `NOT_FOUND` (error contract: the
 * resource does not exist), the same answer as disconnecting an AI assistant
 * the user never connected. Answers 404 while
 * `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off.
 *
 * @route DELETE /api/v1/protected/whatsapp-assistant/link
 * @module routes/whatsapp-assistant/protected/unlink
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { unlinkPhone } from '../../../whatsapp/linking/link-status';
import { assertAssistantEnabled } from './assistant-guard';

/**
 * DELETE /api/v1/protected/whatsapp-assistant/link
 * Unlink the actor's WhatsApp number.
 */
export const unlinkWhatsAppRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: '/link',
    summary: 'Unlink the WhatsApp number',
    description:
        "Revokes the authenticated user's active WhatsApp link. Returns 204 No Content; 404 when the user has no active link or the assistant is switched off.",
    tags: ['WhatsApp Assistant'],
    responseSchema: z.null(),
    options: {
        customRateLimit: { requests: 30, windowMs: 60000 }
    },
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        assertAssistantEnabled();

        const { unlinked } = await unlinkPhone({ userId: actor.id, now: new Date() });
        if (!unlinked) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'No active WhatsApp link');
        }
        return undefined;
    }
});
