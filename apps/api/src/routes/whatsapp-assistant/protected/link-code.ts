/**
 * POST /api/v1/protected/whatsapp-assistant/link-code
 *
 * Issues a single-use `HOS-XXXX-XXXX` code (15 minutes) that the user sends
 * from their phone to bind that number to their account (spec 6.4 steps 1-2,
 * AC-5). Any earlier pending code of the user is invalidated.
 *
 * `waMeUrl` opens the chat with the assistant with the code prefilled. It is
 * `null` when `HOSPEDA_WHATSAPP_DISPLAY_PHONE` is not configured: the code is
 * still issued and the panel shows it for the user to send by hand.
 * `assistantPhone` is the same number formatted for people (HOS-3236), so the
 * panel can show it as text; `null` under the same condition.
 *
 * A user who already has an active link answers 409 `ALREADY_EXISTS`
 * (`reason: WHATSAPP_ALREADY_LINKED`); they must unlink first. Answers 404
 * while `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off.
 *
 * @route POST /api/v1/protected/whatsapp-assistant/link-code
 * @module routes/whatsapp-assistant/protected/link-code
 */
import { ServiceErrorCode, WhatsAppLinkCodeResponseSchema } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { createProtectedRoute } from '../../../utils/route-factory';
import { resolveAssistantPhone } from '../../../whatsapp/linking/assistant-phone';
import { issueLinkCode, WhatsappAlreadyLinkedError } from '../../../whatsapp/linking/link-service';
import { resolveWaMeUrl } from '../../../whatsapp/linking/wa-me-url';
import { assertAssistantEnabled } from './assistant-guard';

/**
 * POST /api/v1/protected/whatsapp-assistant/link-code
 * Issue a link code for the actor.
 */
export const issueWhatsAppLinkCodeRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/link-code',
    summary: 'Issue a WhatsApp link code',
    description:
        'Issues a single-use code (valid 15 minutes) the user sends from their phone to link it to their account, plus a wa.me link that opens the chat with the code prefilled and the assistant number formatted for display (both null when the assistant number is not configured). 409 when the user already has an active link; 404 while the assistant is switched off.',
    tags: ['WhatsApp Assistant'],
    responseSchema: WhatsAppLinkCodeResponseSchema,
    options: {
        customRateLimit: { requests: 10, windowMs: 60000 }
    },
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        assertAssistantEnabled();

        try {
            const { code, expiresAt } = await issueLinkCode({ userId: actor.id, now: new Date() });
            const { url } = resolveWaMeUrl({
                code,
                displayPhone: env.HOSPEDA_WHATSAPP_DISPLAY_PHONE
            });
            const { phone } = resolveAssistantPhone({
                displayPhone: env.HOSPEDA_WHATSAPP_DISPLAY_PHONE
            });
            return { code, expiresAt, waMeUrl: url, assistantPhone: phone };
        } catch (error) {
            if (error instanceof WhatsappAlreadyLinkedError) {
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'The account already has a linked WhatsApp number'
                );
            }
            throw error;
        }
    }
});
