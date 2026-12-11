/**
 * The buttons sender of the linking port (HOS-2939 phone conflict): its type
 * and the real implementation. Split out of `linking-port.ts` (size limit).
 *
 * @module whatsapp/linking/link-buttons
 */

import { sendWhatsAppMessage } from '../channel/outbound-sender';
import type { SendReplyResult } from '../processing/inbound-processor';

/** Sends a buttons message to the sender (HOS-2939 phone conflict). */
export type SendLinkButtons = (input: {
    readonly toE164: string;
    readonly inboundId: string;
    readonly body: string;
    readonly buttons: readonly { readonly id: string; readonly title: string }[];
}) => Promise<SendReplyResult>;

/** The real buttons sender: a `reply` message with the 24 h window check. */
export const defaultSendLinkButtons: SendLinkButtons = async (input) => {
    const result = await sendWhatsAppMessage({
        userId: null,
        toE164: input.toE164,
        kind: 'reply',
        inboundId: input.inboundId,
        content: { type: 'buttons', body: input.body, buttons: input.buttons }
    });
    return result.ok ? { ok: true } : { ok: false, code: result.error.code };
};
