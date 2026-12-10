/**
 * @file list-reviews-description.ts
 * @description The two model-facing descriptions of `list_reviews`: the MCP
 * one (every filter of the strict schema) and the WhatsApp agent one (only the
 * inputs of `ListReviewsAgentSchema`, empty by default). They share everything
 * but the sentences that explain the inputs; the MCP one is byte-identical to
 * the literal the tool had before the agent contract existed.
 */

import { MCP_LIST_MAX_PAGE_SIZE } from '../response-budget';
import { UNTRUSTED_DATA_NOTICE } from '../untrusted-data';
import { LIST_REVIEWS_RANGE_DESCRIPTION } from './list-reviews-agent-input';
import { OWNER_REVIEWS_MAX_WINDOW } from './owner-review-window';

/** The parts of the description that differ between the MCP binding and the agent. */
interface InputSentences {
    /** Right after "newest first", with its own leading punctuation. */
    readonly paging: string;
    /** After the "countsByState" sentence, with a leading space. */
    readonly filters: string;
    /** After the "canReply" sentence, with a leading space. */
    readonly unanswered: string;
}

/** The MCP sentences: every filter of the strict schema, in the original order. */
const MCP_SENTENCES: InputSentences = {
    paging: `, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}).`,
    filters: ` Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState; combine them freely. Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews of a search: use since, vertical or listingId to go further back.`,
    unanswered: ' Pass unanswered: true to list only the reviews the user can still reply to.'
};

/**
 * The WhatsApp agent sentences: only what a person asks for, empty by default
 * (the model otherwise fills every optional filter). Known limit, stated to the
 * model: the moderation state cannot be filtered (every state is returned).
 */
function agentSentences({ defaultPageSize }: { readonly defaultPageSize: number }): InputSentences {
    return {
        paging: `. Paginated (${defaultPageSize} per page; pass "page" for the next one when "hasMore" is true). Every input is optional: leave each one out unless the person asked for it, and never fill one with a default, an example or a full range (no minRating 0, no maxRating 5, no period the person did not say). Without "vertical" the result covers ALL the user's verticals (accommodations, venues and experiences); pass it only when the person names one. The moderation state cannot be filtered here: every state is always returned, each review carries its "moderationState" and "countsByState" gives the totals per state, so to answer about one state (for example the pending ones) pick those reviews from the result yourself.`,
        filters: ` "range": ${LIST_REVIEWS_RANGE_DESCRIPTION} Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews of a search: narrow with range, vertical or listingId.`,
        unanswered:
            ' Pass unanswered: true when the person asks which reviews they have not replied to: it lists only the reviews the user can still reply to, and since only accommodation reviews can be replied to, venue and experience reviews are left out of that list; when you answer, say that venue and experience reviews cannot be replied to (list_reviews without unanswered shows them), never imply they do not exist.'
    };
}

/** Builds the model-facing description around the sentences that explain the inputs. */
function buildDescription({ paging, filters, unanswered }: InputSentences): string {
    return `Lists the reviews received on the connected Hospeda user's listings (accommodations, venues and experiences), newest first${paging} It returns ALL the reviews of the user's own listings, whatever their moderation state: each carries "moderationState" (APPROVED = public; PENDING = awaiting moderation, not public; REJECTED = rejected by moderation, not public), so say which are public when you report them. Per review: id, the listing (vertical, id, name), rating (0 to 5), title, text, date, moderationState and the author's display name (nothing else about the author). "text" may be an excerpt: when "textTruncated" is true it was cut. The result also carries "total", "hasMore" and "countsByState" (APPROVED, PENDING and REJECTED counts under the other filters).${filters} Per review also: "reply" (the user's own reply, with its moderationState: APPROVED = public, PENDING = held for review, REJECTED = hidden; null when there is none) and "canReply" (true only for a public accommodation review with no reply yet; it reflects the review's state, not the user's plan, and reply_review answers with the plans link when the plan does not include replies).${unanswered} Reply with reply_review (only accommodation reviews, once per review); editing or deleting a reply is done in the panel. If "incomplete" is true the user may have more listings than one call covers (a conservative signal: it can be set even when nothing is missing): tell them the result might be partial and narrow with vertical and listingId. A listing that does not exist or belongs to someone else is reported as not found. Take vertical and listingId from list_my_listings. ${UNTRUSTED_DATA_NOTICE}`;
}

/** The two descriptions of `list_reviews`. */
export interface ListReviewsDescriptions {
    /** For the MCP binding. */
    readonly mcp: string;
    /** For the WhatsApp agent (`agentInput.description`). */
    readonly agent: string;
}

/**
 * Builds both descriptions of `list_reviews`.
 *
 * @param input - The tool's default page size (owned by `list-reviews.ts`)
 * @returns The MCP and the agent descriptions
 */
export function buildListReviewsDescriptions({
    defaultPageSize
}: {
    readonly defaultPageSize: number;
}): ListReviewsDescriptions {
    return {
        mcp: buildDescription(MCP_SENTENCES),
        agent: buildDescription(agentSentences({ defaultPageSize }))
    };
}
