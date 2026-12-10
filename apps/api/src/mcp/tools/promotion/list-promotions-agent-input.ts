/**
 * @file list-promotions-agent-input.ts
 * @description The contract the WhatsApp agent sees for `list_promotions`.
 *
 * Asked «tengo promociones activas?», a non-strict model called
 * `list_my_listings` and then `list_promotions` once per listing it picked
 * (`{"page":1,"status":"active","pageSize":20,"vertical":…,"listingId":…}`),
 * skipping the owner's other listings, so an active promotion was missing from
 * the answer (staging, 2026-12-09 and 2026-12-10).
 *
 * The agent is shown `status`, `vertical`, `listingId` and `page`, each told to
 * be left out unless the person asked for it; one call without `listingId` and
 * `vertical` already covers every listing of every vertical with promotions.
 * `pageSize` is not shown and is stripped, and values that narrow nothing
 * (`status: "active"`, the default, and `page: 1`) map to absent. The MCP
 * schema is untouched and stays strict; `runTool` still validates the mapped
 * input against it.
 *
 * Known limit: a real `listingId` the person never named cannot be told apart
 * from one they did, so it is forwarded; the description is the only defence.
 */

import { z } from 'zod';
import { ListingToolVerticalSchema } from '../listing/listing-services';
import type { ToolDefinitionBase } from '../tool-definition';
import { PROMOTION_STATUSES } from './promotion-status';

/** The `status` the tool applies when the call does not say. */
export const LIST_PROMOTIONS_DEFAULT_STATUS = 'active';

/** The `status` filter values: every state, plus `all`. */
export const LIST_PROMOTIONS_STATUS_FILTERS = [...PROMOTION_STATUSES, 'all'] as const;

/** The schema the agent model sees. Unknown keys (`pageSize`) are stripped. */
export const ListPromotionsAgentSchema = z
    .object({
        status: z
            .enum(LIST_PROMOTIONS_STATUS_FILTERS)
            .optional()
            .describe(
                `Leave it out for the ${LIST_PROMOTIONS_DEFAULT_STATUS} promotions (the default). Only when the person asks for others: scheduled (starts later), paused, draft, ended or all.`
            ),
        vertical: ListingToolVerticalSchema.optional().describe(
            'Only when the person names a vertical. Leave it out to cover every vertical of the user that has promotions. Required when listingId is given.'
        ),
        listingId: z
            .uuid()
            .optional()
            .describe(
                "Only when the person names one specific listing: its id from list_my_listings (needs vertical). Leave it out to cover ALL the user's listings in one call."
            ),
        page: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('The next page, only when the previous result had hasMore true.')
    })
    .superRefine((input, ctx) => {
        if (input.listingId !== undefined && input.vertical === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['vertical'],
                message: 'vertical is required when listingId is given'
            });
        }
    });

/**
 * Maps a parsed agent input onto the real `list_promotions` input. Values that
 * narrow nothing are dropped, so an absent field keeps the tool's default.
 *
 * @param input - Output of {@link ListPromotionsAgentSchema}
 * @returns The real tool input
 */
export function toListPromotionsInput({
    parsed
}: {
    readonly parsed: Record<string, unknown>;
}): Record<string, unknown> {
    const { status, vertical, listingId, page } = parsed;
    const out: Record<string, unknown> = {};
    if (status !== undefined && status !== LIST_PROMOTIONS_DEFAULT_STATUS) {
        out.status = status;
    }
    if (vertical !== undefined) {
        out.vertical = vertical;
    }
    if (listingId !== undefined) {
        out.listingId = listingId;
    }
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
