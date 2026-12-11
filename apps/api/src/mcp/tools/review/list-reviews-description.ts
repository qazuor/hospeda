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
import { OWNER_REVIEWS_MAX_WINDOW } from './owner-review-window';

/** The parts of the description that differ between the MCP binding and the agent. */
interface InputSentences {
    /** Right after "newest first", with its own leading punctuation. */
    readonly paging: string;
    /** After the "countsByState" sentence, with a leading space. */
    readonly filters: string;
    /** After the "canReply" sentence, with a leading space. */
    readonly unanswered: string;
    /** After "might be partial", with a leading space. */
    readonly partial: string;
    /** Before the untrusted-data notice, with a leading space ('' for none). */
    readonly source: string;
}

/** The MCP sentences: every filter of the strict schema, in the original order. */
const MCP_SENTENCES: InputSentences = {
    paging: `, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}).`,
    filters: ` Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState; combine them freely. Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews of a search: use since, vertical or listingId to go further back.`,
    unanswered: ' Pass unanswered: true to list only the reviews the user can still reply to.',
    partial: ' and narrow with vertical and listingId',
    source: ' Take vertical and listingId from list_my_listings.'
};

/**
 * The WhatsApp agent sentences: only what a person asks for, empty by default
 * (the model otherwise fills every optional filter). Known limit, stated to the
 * model: the moderation state cannot be filtered (every state is returned).
 */
function agentSentences(): InputSentences {
    return {
        paging: `. Paginated (${MCP_LIST_MAX_PAGE_SIZE} per page; pass "page" for the next one when "hasMore" is true). The only input is "unanswered" (see below) and "page": there is NO filter by listing, vertical, period, rating or moderation state, so never try to pass one. ONE call returns the reviews of ALL the user's listings, of every vertical (accommodations, venues and experiences), in every moderation state. When the person asks about one listing, one vertical, one period or one rating, call the tool once and choose those reviews from the result yourself (each review carries its listing, rating, date and "moderationState"; "countsByState" gives the totals per state, for all the reviews).`,
        filters: ` Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews. If the person asks about a period older than the reviews returned, tell them they can see all their reviews in «Reseñas recibidas» in their Hospeda account.`,
        unanswered:
            ' Pass unanswered: true when the person asks which reviews they have not replied to: it lists only the reviews the user can still reply to, and since only accommodation reviews can be replied to, venue and experience reviews are left out of that list; when you answer, say that venue and experience reviews cannot be replied to (list_reviews without unanswered shows them), never imply they do not exist.',
        partial: '',
        source: ''
    };
}

/** Builds the model-facing description around the sentences that explain the inputs. */
function buildDescription({
    paging,
    filters,
    unanswered,
    partial,
    source
}: InputSentences): string {
    return `Lists the reviews received on the connected Hospeda user's listings (accommodations, venues and experiences), newest first${paging} It returns ALL the reviews of the user's own listings, whatever their moderation state: each carries "moderationState" (APPROVED = public; PENDING = awaiting moderation, not public; REJECTED = rejected by moderation, not public), so say which are public when you report them. Per review: id, the listing (vertical, id, name), rating (0 to 5), title, text, date, moderationState and the author's display name (nothing else about the author). "text" may be an excerpt: when "textTruncated" is true it was cut. The result also carries "total", "hasMore" and "countsByState" (APPROVED, PENDING and REJECTED counts under the other filters).${filters} Per review also: "reply" (the user's own reply, with its moderationState: APPROVED = public, PENDING = held for review, REJECTED = hidden; null when there is none) and "canReply" (true only for a public accommodation review with no reply yet; it reflects the review's state, not the user's plan, and reply_review answers with the plans link when the plan does not include replies).${unanswered} Reply with reply_review (only accommodation reviews, once per review); editing or deleting a reply is done in the panel. If "incomplete" is true the user may have more listings than one call covers (a conservative signal: it can be set even when nothing is missing): tell them the result might be partial${partial}. A listing that does not exist or belongs to someone else is reported as not found.${source} ${UNTRUSTED_DATA_NOTICE}`;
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
 * @returns The MCP and the agent descriptions
 */
export function buildListReviewsDescriptions(): ListReviewsDescriptions {
    return {
        mcp: buildDescription(MCP_SENTENCES),
        agent: buildDescription(agentSentences())
    };
}
