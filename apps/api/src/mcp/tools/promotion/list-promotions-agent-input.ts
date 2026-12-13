/**
 * @file list-promotions-agent-input.ts
 * @description The contract the WhatsApp agent sees for `list_promotions`.
 *
 * Asked «tengo promociones activas?», a non-strict model invented filters
 * (`vertical`, `listingId`, even an all-`f` placeholder id) and called the tool
 * up to seven times, so an active promotion was missing from the answer
 * (staging, 2026-12-09 to 2026-12-11). Telling it in the description to leave
 * them out did not work, and dropping only neutral values cannot stop an
 * invented real one.
 *
 * So the agent is shown only `page`. The tool lists the promotions of EVERY
 * status of every listing of every vertical (status `all`), and the model
 * narrows the result in its reply when the person asked about one listing, one
 * vertical or one state (active by default). Any other key (`status`,
 * `vertical`, `listingId`, `pageSize`) is stripped. The page size is
 * always the largest the tool allows. The MCP schema is untouched and stays
 * strict; `runTool` still validates the mapped input against it.
 */

import { z } from 'zod';
import { MCP_LIST_MAX_PAGE_SIZE } from '../response-budget';
import type { ToolDefinitionBase } from '../tool-definition';
import { PROMOTION_STATUSES } from './promotion-status';

/** The `status` the tool applies when the call does not say. */
export const LIST_PROMOTIONS_DEFAULT_STATUS = 'active';

/**
 * The `status` the agent path always requests: every state, so each item carries
 * its own status and the model narrows in its reply.
 */
export const LIST_PROMOTIONS_AGENT_STATUS = 'all';

/** The `status` filter values of the real tool: every state, plus `all`. */
export const LIST_PROMOTIONS_STATUS_FILTERS = [...PROMOTION_STATUSES, 'all'] as const;

/** The schema the agent model sees. Every other key is stripped. */
export const ListPromotionsAgentSchema = z.object({
    page: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('The next page, only when the previous result had hasMore true.')
});

/**
 * Maps a parsed agent input onto the real `list_promotions` input. The page
 * size is always the maximum; page 1 maps to absent.
 *
 * @param input - Output of {@link ListPromotionsAgentSchema}
 * @returns The real tool input
 */
export function toListPromotionsInput({
    parsed
}: {
    readonly parsed: Record<string, unknown>;
}): Record<string, unknown> {
    const { page } = parsed;
    const out: Record<string, unknown> = {
        status: LIST_PROMOTIONS_AGENT_STATUS,
        pageSize: MCP_LIST_MAX_PAGE_SIZE
    };
    if (typeof page === 'number' && page > 1) {
        out.page = page;
    }
    return out;
}

/**
 * Builds the `agentInput` of `list_promotions`.
 *
 * @param input - The agent description
 * @returns The agent contract for {@link ToolDefinitionBase.agentInput}
 */
export function buildListPromotionsAgentInput({
    description
}: {
    readonly description: string;
}): NonNullable<ToolDefinitionBase['agentInput']> {
    return {
        schema: ListPromotionsAgentSchema,
        description,
        toToolInput: (parsed) => toListPromotionsInput({ parsed })
    };
}
