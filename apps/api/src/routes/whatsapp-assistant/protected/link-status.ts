/**
 * GET /api/v1/protected/whatsapp-assistant/link
 *
 * Whether the actor has a WhatsApp number linked (spec 6.4, AC-5), plus the
 * assistant's access and usage this month (n / limit, T-049). The number is
 * masked, never returned in full. `assistantPhone` is Hospeda's assistant
 * number formatted for people (HOS-3236), so a linked user can find the chat
 * again; `null` when `HOSPEDA_WHATSAPP_DISPLAY_PHONE` is unset. Answers 404 while
 * `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off.
 *
 * @route GET /api/v1/protected/whatsapp-assistant/link
 * @module routes/whatsapp-assistant/protected/link-status
 */
import { WhatsAppLinkStatusResponseSchema } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { createProtectedRoute } from '../../../utils/route-factory';
import { getWhatsAppUsageStatus } from '../../../whatsapp/gate/whatsapp-usage-status';
import { resolveAssistantPhone } from '../../../whatsapp/linking/assistant-phone';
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
        'Returns whether the authenticated user has a WhatsApp number linked (number masked, link date), whether the plan gives access, whether the add-on can be offered, the interactions used this month against the limit (a number, or "unlimited"), and the assistant number formatted for display (null when not configured). 404 while the assistant is switched off.',
    tags: ['WhatsApp Assistant'],
    responseSchema: WhatsAppLinkStatusResponseSchema,
    options: {
        customRateLimit: { requests: 120, windowMs: 60000 }
    },
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        assertAssistantEnabled();

        const [link, usage] = await Promise.all([
            getLinkStatus({ userId: actor.id }),
            getWhatsAppUsageStatus({ userId: actor.id, now: new Date() })
        ]);

        const { phone } = resolveAssistantPhone({
            displayPhone: env.HOSPEDA_WHATSAPP_DISPLAY_PHONE
        });

        return { ...link, ...usage, assistantPhone: phone };
    }
});
