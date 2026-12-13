/**
 * @file list-promotions-description.ts
 * @description The two model-facing descriptions of `list_promotions`: the MCP
 * one (every filter of the strict schema) and the WhatsApp agent one (only the
 * inputs of `ListPromotionsAgentSchema`, empty by default, one call for every
 * listing). They share everything but the sentences that explain the inputs;
 * the MCP one is byte-identical to the literal the tool had before the agent
 * contract existed.
 */

import { MCP_LIST_MAX_PAGE_SIZE } from '../response-budget';
import { readPromotionScopes } from './promotion-reader';

/** The verticals that have promotions, for the model-facing description. */
function describeScopeVerticals(): string {
    return [...new Set(Object.values(readPromotionScopes()).map((scope) => scope.vertical))].join(
        ' or '
    );
}

/** The parts of the description that differ between the MCP binding and the agent. */
interface InputSentences {
    /** Right after "for their listings", with its own leading punctuation. */
    readonly paging: string;
    /** After the "textTruncated" sentence, with a leading space. */
    readonly filters: string;
    /** Before "Always answer in Spanish", with a leading space ('' for none). */
    readonly source: string;
}

/** The MCP sentences: every filter of the strict schema, in the original order. */
function mcpSentences(): InputSentences {
    return {
        paging: `, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}). By default only the active ones; use "status" (active, scheduled, paused, draft, ended, all) to see the others, and "countsByStatus" to say how many there are in each state.`,
        filters: ` Filters: vertical (${describeScopeVerticals()}), listingId (needs vertical; includes the promotions that apply to all listings of its vertical). A vertical without promotions is refused.`,
        source: ' Take vertical and listingId from list_my_listings.'
    };
}

/**
 * The WhatsApp agent sentences: one call for every listing, each input empty
 * unless the person asked for it.
 */
function agentSentences(): InputSentences {
    return {
        paging: `. The only input is "page": there is NO filter by listing, vertical or status, so never try to pass one. ONE call returns the promotions, of EVERY status, of ALL the user's listings, of every vertical that has promotions (${describeScopeVerticals()}): use it for any question (for example «tengo promociones activas?»), never call it more than once for the same question and never pick some listings yourself. When the person asks about one listing or one vertical, choose those promotions from the result yourself (each one carries its vertical and "appliesTo"). Every item carries its "status": by default mention only the active ones, and mention the paused, scheduled, draft or ended ones only when the person asks for them ("countsByStatus" says how many there are in each state). Pass "page" for the next page when "hasMore" is true. If "countsByStatus.active" is greater than the number of active items you received and "hasMore" is true, call again with the next page before answering: never say there are no active promotions while "countsByStatus.active" is above zero.`,
        filters:
            ' A promotion that applies to all the listings of its vertical says so in "appliesTo"; it covers only the listings in "ownListings". "ownListings" is the user\'s own listings (id, vertical, short name). When the person names a listing id or name that is NOT in it and "ownListingsPartial" is absent, say you did not find that listing among theirs and do NOT present any promotion as belonging to it (answer the same way for an id that belongs to someone else and for one that does not exist; never say which). When "ownListingsPartial" is true or "ownListings" is missing, the list is incomplete: never say a listing is not theirs; say you cannot confirm it from here, share only what the result says about promotions that apply to all their listings of a vertical, and give the link.',
        source: ''
    };
}

/** Builds the model-facing description around the sentences that explain the inputs. */
function buildDescription({ paging, filters, source }: InputSentences): string {
    return `Lists the promotions the connected Hospeda user created for their listings${paging} "Active" means published and in force: it does NOT mean every tourist sees it. A free tourist sees only a selection of the "audience: all" promotions and the "audience: vip" ones (only for VIP tourists) are locked for them, so never promise visibility. Per promotion: id, vertical, "appliesTo" (one listing, with its name, or all the user's listings of that vertical), title, description, "benefit" (percentage 1 to 100; fixed in cents, format it yourself; free_night; or a special_offer text), minNights (null when none), validFrom, validUntil (null = no end), "window" (a promotion may be in force only in a weekly window: weekdays 0=Sunday to 6=Saturday with a start and end time; null = all period), audience, status, "pausedByPlan" (true when it was paused because the user's plan stopped including the "Solo VIP" option: say so and give the link) and redemptions. "description" may be an excerpt: when "textTruncated" is true it was cut.${filters} If "incomplete" is true the result may be partial: tell the user. This tool cannot create, edit, pause or delete a promotion: the "action" link opens the panel where the user does it.${source} Always answer in Spanish and give the link.`;
}

/** The two descriptions of `list_promotions`. */
export interface ListPromotionsDescriptions {
    /** For the MCP binding. */
    readonly mcp: string;
    /** For the WhatsApp agent (`agentInput.description`). */
    readonly agent: string;
}

/** Both descriptions of `list_promotions`, built once at module load. */
export const LIST_PROMOTIONS_DESCRIPTIONS: ListPromotionsDescriptions = {
    mcp: buildDescription(mcpSentences()),
    agent: buildDescription(agentSentences())
};
