/**
 * @file list-reviews-agent-input.ts
 * @description The contract the WhatsApp agent sees for `list_reviews`.
 *
 * Every filter of the real tool is optional, and a non-strict model fills them
 * with INVENTED values nobody asked for: a `vertical`, a `listingId` (sometimes
 * a placeholder, sometimes the wrong listing), a period, a rating bound, a
 * `moderationState`. Telling it in the description to leave them out did not
 * work, and dropping only neutral values cannot stop an invented real one.
 *
 * So the agent is not shown those filters at all. It sees `unanswered` (a
 * yes/no question people really ask: «qué reseñas no respondí?») and `page`.
 * The tool then lists the reviews of EVERY listing of EVERY vertical, in every
 * moderation state, and the model narrows the result in its reply when the
 * person asked about one listing, one period or one rating. Any other key the
 * model sends (`vertical`, `listingId`, `range`, `since`, `minRating`,
 * `maxRating`, `moderationState`, `pageSize`) is stripped. The page size is
 * always the largest the tool allows, so a normal owner's reviews are not cut
 * into pages the model might not follow. The MCP schema is untouched and stays
 * strict; `runTool` still validates the mapped input against it.
 */

import { z } from 'zod';
import { MCP_LIST_MAX_PAGE_SIZE } from '../response-budget';
import type { ToolDefinitionBase } from '../tool-definition';

/** The schema the agent model sees. Every other key is stripped. */
export const ListReviewsAgentSchema = z.object({
    unanswered: z
        .boolean()
        .optional()
        .describe(
            'true only when the person asks for the reviews they have not replied to: lists only the reviews the user can still reply to (public accommodation reviews with no reply yet). Leave it out otherwise.'
        ),
    page: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('The next page, only when the previous result had hasMore true.')
});

/**
 * Maps a parsed agent input onto the real `list_reviews` input. Values that
 * narrow nothing are dropped, so an absent field keeps the tool's default; the
 * page size is always the maximum.
 *
 * @param input - Output of {@link ListReviewsAgentSchema}
 * @returns The real tool input
 */
export function toListReviewsInput({
    parsed
}: {
    readonly parsed: Record<string, unknown>;
}): Record<string, unknown> {
    const { unanswered, page } = parsed;
    const out: Record<string, unknown> = { pageSize: MCP_LIST_MAX_PAGE_SIZE };
    if (unanswered === true) {
        out.unanswered = true;
    }
    if (typeof page === 'number' && page > 1) {
        out.page = page;
    }
    return out;
}

/**
 * Builds the `agentInput` of `list_reviews`.
 *
 * @param input - The agent description
 * @returns The agent contract for {@link ToolDefinitionBase.agentInput}
 */
export function buildListReviewsAgentInput({
    description
}: {
    readonly description: string;
}): NonNullable<ToolDefinitionBase['agentInput']> {
    return {
        schema: ListReviewsAgentSchema,
        description,
        toToolInput: (parsed) => toListReviewsInput({ parsed })
    };
}
