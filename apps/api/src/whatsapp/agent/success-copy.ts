/**
 * The text the owner gets after Enviar ran a write (HOS-2926, spec §6.4 point 3).
 *
 * Most tools answer the generic `actionSent`. A tool whose result can mean two
 * different things to the owner gets its own text here, read from the tool's
 * result. This is a map of the WhatsApp channel, not of the tool registry:
 * the tools stay channel-agnostic.
 *
 * - `reply_review`: a reply the content filter held is saved but NOT public, so
 *   "Listo, ya está hecho" would be false (AC-22). The text follows `published`.
 *   A result that does not say whether it was published answers the generic
 *   text, which claims nothing about the public page.
 *
 * @module whatsapp/agent/success-copy
 */

import { z } from 'zod';
import { WHATSAPP_COPY } from '../copy';

/** What `reply_review` answers on send, as far as the success text needs it. */
const ReviewReplySentSchema = z.looseObject({
    status: z.literal('sent'),
    published: z.boolean()
});

/** Success text per tool, from the tool's result. */
const SUCCESS_TEXT_BY_TOOL: Readonly<Record<string, (data: unknown) => string>> = {
    reply_review: (data) => {
        const parsed = ReviewReplySentSchema.safeParse(data);
        if (!parsed.success) return WHATSAPP_COPY.actionSent;
        return parsed.data.published
            ? WHATSAPP_COPY.reviewReplyPublished
            : WHATSAPP_COPY.reviewReplyHeld;
    }
};

/**
 * The text to send after a write ran successfully.
 *
 * @param input - The tool's registry name and the data it answered with.
 * @returns The tool's own success text, or {@link WHATSAPP_COPY.actionSent}.
 */
export function successTextFor(input: {
    readonly toolName: string;
    readonly data: unknown;
}): string {
    if (!Object.hasOwn(SUCCESS_TEXT_BY_TOOL, input.toolName)) return WHATSAPP_COPY.actionSent;
    const build = SUCCESS_TEXT_BY_TOOL[input.toolName];
    return build ? build(input.data) : WHATSAPP_COPY.actionSent;
}
