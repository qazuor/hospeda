/**
 * `list_reviews` agent input: the contract the WhatsApp agent sees instead of
 * the strict MCP schema. A non-strict model filled every optional filter of the
 * real tool with invented values (staging smoke, 2026-12-10), hiding reviews of
 * other verticals and PENDING ones. The agent now sees no filter at all (only
 * `unanswered` and `page`); the tool lists everything and the model narrows it
 * in its reply.
 *
 * @module test/mcp/tools/review/list-reviews.agent-input
 */

import { describe, expect, it } from 'vitest';
import { MCP_LIST_MAX_PAGE_SIZE } from '../../../../src/mcp/tools/response-budget';
import {
    ListReviewsInputSchema,
    listReviewsTool
} from '../../../../src/mcp/tools/review/list-reviews';
import {
    ListReviewsAgentSchema,
    toListReviewsInput
} from '../../../../src/mcp/tools/review/list-reviews-agent-input';
import { OWNER_REVIEWS_MAX_WINDOW } from '../../../../src/mcp/tools/review/owner-review-window';
import { UNTRUSTED_DATA_NOTICE } from '../../../../src/mcp/tools/untrusted-data';

/** The MCP description exactly as `list_reviews` had it before the agent contract (origin/staging 661ff65bc7). */
const MCP_DESCRIPTION_BEFORE_AGENT_INPUT = `Lists the reviews received on the connected Hospeda user's listings (accommodations, venues and experiences), newest first, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}). It returns ALL the reviews of the user's own listings, whatever their moderation state: each carries "moderationState" (APPROVED = public; PENDING = awaiting moderation, not public; REJECTED = rejected by moderation, not public), so say which are public when you report them. Per review: id, the listing (vertical, id, name), rating (0 to 5), title, text, date, moderationState and the author's display name (nothing else about the author). "text" may be an excerpt: when "textTruncated" is true it was cut. The result also carries "total", "hasMore" and "countsByState" (APPROVED, PENDING and REJECTED counts under the other filters). Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState; combine them freely. Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews of a search: use since, vertical or listingId to go further back. Per review also: "reply" (the user's own reply, with its moderationState: APPROVED = public, PENDING = held for review, REJECTED = hidden; null when there is none) and "canReply" (true only for a public review with no reply yet; it reflects the review's state, not the user's plan, and reply_review answers with the plans link when the plan does not include replies). Pass unanswered: true to list only the reviews the user can still reply to. Reply with reply_review (public reviews of accommodations, venues and experiences, once per review); editing or deleting a reply is done in the panel. If "incomplete" is true the user may have more listings than one call covers (a conservative signal: it can be set even when nothing is missing): tell them the result might be partial and narrow with vertical and listingId. A listing that does not exist or belongs to someone else is reported as not found. Take vertical and listingId from list_my_listings. ${UNTRUSTED_DATA_NOTICE}`;

const LISTING_ID = 'a1111111-1111-4111-8111-111111111111';

/** Parses with the agent schema, then maps, as the WhatsApp adapter does. */
function mapAgentInput(raw: Record<string, unknown>): Record<string, unknown> {
    const parsed = ListReviewsAgentSchema.parse(raw);
    return toListReviewsInput({ parsed });
}

const INVENTED_FILTERS = {
    vertical: 'accommodation',
    listingId: LISTING_ID,
    range: '30d',
    since: '2024-01-01',
    minRating: 2,
    maxRating: 4,
    moderationState: 'APPROVED',
    pageSize: 3
};

describe('ListReviewsAgentSchema + toListReviewsInput', () => {
    it.each(Object.entries(INVENTED_FILTERS))('should strip the invented %s', (key, value) => {
        // Act
        const parsed = ListReviewsAgentSchema.parse({ [key]: value });
        const mapped = mapAgentInput({ [key]: value });

        // Assert: the key is gone before and after mapping; only the page size is set
        expect(parsed).toEqual({});
        expect(mapped).toEqual({ pageSize: MCP_LIST_MAX_PAGE_SIZE });
        expect(ListReviewsInputSchema.safeParse(mapped).success).toBe(true);
    });

    it('should not hide the invented filters behind a validation error (no refine, no range check)', () => {
        expect(ListReviewsAgentSchema.safeParse({ range: 'previous_month' }).success).toBe(true);
        expect(ListReviewsAgentSchema.safeParse({ listingId: LISTING_ID }).success).toBe(true);
    });

    it('should map the staging smoke input to unanswered alone at the maximum page size (regression)', () => {
        // Arrange: the tool_calls logged for «qué reseñas no respondí?»
        const logged = {
            page: 1,
            unanswered: true,
            ...INVENTED_FILTERS,
            minRating: 0,
            maxRating: 5
        };

        // Act / Assert
        expect(mapAgentInput(logged)).toEqual({
            unanswered: true,
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
    });

    it('should map an empty input to the maximum page size, so every vertical and state is listed', () => {
        expect(mapAgentInput({})).toEqual({ pageSize: MCP_LIST_MAX_PAGE_SIZE });
    });

    it('should drop values that narrow nothing and keep a later page', () => {
        expect(mapAgentInput({ unanswered: false, page: 1 })).toEqual({
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
        expect(mapAgentInput({ page: 3 })).toEqual({
            page: 3,
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
    });

    it('should keep every filter in the MCP schema, unchanged', () => {
        // Act
        const parsed = ListReviewsInputSchema.safeParse({
            vertical: 'venue',
            listingId: LISTING_ID,
            since: '2026-11-11',
            minRating: 1,
            maxRating: 2,
            moderationState: 'PENDING',
            pageSize: 5
        });

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toMatchObject({
            vertical: 'venue',
            listingId: LISTING_ID,
            since: '2026-11-11',
            minRating: 1,
            maxRating: 2,
            moderationState: 'PENDING',
            pageSize: 5
        });
    });
});

describe('list_reviews descriptions', () => {
    const agentDescription = listReviewsTool.agentInput?.description ?? '';

    it('should tell the agent there is no filter and that it narrows the result itself', () => {
        expect(agentDescription).toContain('there is NO filter by listing, vertical, period');
        expect(agentDescription).toContain('choose those reviews from the result yourself');
        expect(agentDescription).toContain("ALL the user's listings, of every vertical");
        expect(agentDescription).toContain('public reviews of any vertical with no reply yet');
    });

    it.each([
        'minRating',
        'maxRating',
        'since,',
        'moderationState;',
        '"range"',
        'pageSize',
        'Take vertical and listingId',
        'narrow with vertical'
    ])('should not offer the removed parameter %j to the agent', (text) => {
        expect(agentDescription).not.toContain(text);
    });

    it('should keep the MCP description byte-identical to the one before the agent contract', () => {
        expect(listReviewsTool.description).toBe(MCP_DESCRIPTION_BEFORE_AGENT_INPUT);
    });

    it('should keep every strict filter in the MCP description', () => {
        expect(listReviewsTool.description).toContain(
            'Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState'
        );
        expect(listReviewsTool.description).not.toContain('"range"');
    });
});
