/**
 * GET /api/v1/protected/whatsapp-assistant/link
 *
 * Whether the actor has a WhatsApp number linked (spec 6.4, AC-5). The number
 * is masked, never returned in full. Answers 404 while
 * `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off.
 *
 * @route GET /api/v1/protected/whatsapp-assistant/link
 * @module routes/whatsapp-assistant/protected/link-status
 */
import { WhatsAppLinkStatusResponseSchema } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { getLinkStatus } from '../../../whatsapp/linking/link-status';
import { assertAssistantEnabled } from './assistant-guard';

/**
 * GET /api/v1/protected/whatsapp-assistant/link
 * Link status of the actor.
 */
export const getWhatsAppLinkStatusRoute = createProtectedRoute({
    method: 'get',
    path: '/link',
    summary: 'WhatsApp link status',
    description:
        'Returns whether the authenticated user has a WhatsApp number linked, with the number masked and the link date. 404 while the assistant is switched off.',
    tags: ['WhatsApp Assistant'],
    responseSchema: WhatsAppLinkStatusResponseSchema,
    options: {
        customRateLimit: { requests: 120, windowMs: 60000 }
    },
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        assertAssistantEnabled();

        return getLinkStatus({ userId: actor.id });
    }
});
