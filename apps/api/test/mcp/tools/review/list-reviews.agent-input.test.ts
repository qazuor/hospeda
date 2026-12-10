/**
 * `list_reviews` agent input: the contract the WhatsApp agent sees instead of
 * the strict MCP schema. A non-strict model filled every optional filter of the
 * real tool with invented values (staging smoke, 2026-12-10), hiding reviews of
 * other verticals and PENDING ones. The agent now sees only what a person asks
 * for, and values that narrow nothing map to absent.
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
    LIST_REVIEWS_RANGE_MAX_DAYS,
    ListReviewsAgentSchema,
    parseListReviewsRange,
    toListReviewsInput
} from '../../../../src/mcp/tools/review/list-reviews-agent-input';
import { OWNER_REVIEWS_MAX_WINDOW } from '../../../../src/mcp/tools/review/owner-review-window';
import { UNTRUSTED_DATA_NOTICE } from '../../../../src/mcp/tools/untrusted-data';

/** The MCP description exactly as `list_reviews` had it before the agent contract (origin/staging 661ff65bc7). */
const MCP_DESCRIPTION_BEFORE_AGENT_INPUT = `Lists the reviews received on the connected Hospeda user's listings (accommodations, venues and experiences), newest first, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}). It returns ALL the reviews of the user's own listings, whatever their moderation state: each carries "moderationState" (APPROVED = public; PENDING = awaiting moderation, not public; REJECTED = rejected by moderation, not public), so say which are public when you report them. Per review: id, the listing (vertical, id, name), rating (0 to 5), title, text, date, moderationState and the author's display name (nothing else about the author). "text" may be an excerpt: when "textTruncated" is true it was cut. The result also carries "total", "hasMore" and "countsByState" (APPROVED, PENDING and REJECTED counts under the other filters). Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState; combine them freely. Paging reaches the newest ${OWNER_REVIEWS_MAX_WINDOW} reviews of a search: use since, vertical or listingId to go further back. Per review also: "reply" (the user's own reply, with its moderationState: APPROVED = public, PENDING = held for review, REJECTED = hidden; null when there is none) and "canReply" (true only for a public accommodation review with no reply yet; it reflects the review's state, not the user's plan, and reply_review answers with the plans link when the plan does not include replies). Pass unanswered: true to list only the reviews the user can still reply to. Reply with reply_review (only accommodation reviews, once per review); editing or deleting a reply is done in the panel. If "incomplete" is true the user may have more listings than one call covers (a conservative signal: it can be set even when nothing is missing): tell them the result might be partial and narrow with vertical and listingId. A listing that does not exist or belongs to someone else is reported as not found. Take vertical and listingId from list_my_listings. ${UNTRUSTED_DATA_NOTICE}`;

/** 2026-12-10 10:00 in Argentina (UTC-3). */
const NOW = new Date('2026-12-10T13:00:00.000Z');
const LISTING_ID = 'a1111111-1111-4111-8111-111111111111';

/** Parses with the agent schema, then maps, as the WhatsApp adapter does. */
function mapAgentInput(raw: Record<string, unknown>): Record<string, unknown> {
    const parsed = ListReviewsAgentSchema.parse(raw);
    return toListReviewsInput({ parsed, now: NOW });
}

describe('parseListReviewsRange', () => {
    it.each([
        ['7d', '2026-12-04'],
        ['30d', '2026-11-11'],
        ['1d', '2026-12-10'],
        [' 15D ', '2026-11-26'],
        ['this_month', '2026-12-01']
    ])('should map %j to the first Argentina day it covers', (range, since) => {
        // Act
        const out = parseListReviewsRange({ range, now: NOW });

        // Assert
        expect(out).toEqual({ ok: true, since });
    });

    it('should use the Argentina day, not the UTC one, near midnight', () => {
        // Arrange: 2026-12-11 01:00 UTC is still 2026-12-10 in Argentina
        const lateNight = new Date('2026-12-11T01:00:00.000Z');

        // Act
        const out = parseListReviewsRange({ range: 'this_month', now: lateNight });

        // Assert
        expect(out).toEqual({ ok: true, since: '2026-12-01' });
        expect(parseListReviewsRange({ range: '1d', now: lateNight })).toEqual({
            ok: true,
            since: '2026-12-10'
        });
    });

    it.each([
        '0d',
        `${LIST_REVIEWS_RANGE_MAX_DAYS + 1}d`,
        'previous_month',
        'week',
        '-3d',
        '1.5d'
    ])('should refuse %j with a message the model can retry on', (range) => {
        // Act
        const out = parseListReviewsRange({ range, now: NOW });

        // Assert
        expect(out.ok).toBe(false);
        if (!out.ok) {
            expect(out.message).toContain('range');
        }
    });
});

describe('ListReviewsAgentSchema + toListReviewsInput', () => {
    it('should reproduce the staging smoke input and forward none of its fillers (regression)', () => {
        // Arrange: the tool_calls logged for «qué reseñas no respondí?»
        const logged = {
            page: 1,
            since: '2024-01-01',
            pageSize: 20,
            vertical: 'accommodation',
            maxRating: 5,
            minRating: 0,
            unanswered: true,
            moderationState: 'APPROVED'
        };

        // Act
        const mapped = mapAgentInput(logged);

        // Assert: no since, no moderation state, no page size, no full-range rating
        expect(mapped).not.toHaveProperty('since');
        expect(mapped).not.toHaveProperty('moderationState');
        expect(mapped).not.toHaveProperty('pageSize');
        expect(mapped).not.toHaveProperty('minRating');
        expect(mapped).not.toHaveProperty('maxRating');
        expect(mapped).not.toHaveProperty('page');
        expect(mapped).toEqual({ unanswered: true, vertical: 'accommodation' });
        expect(ListReviewsInputSchema.safeParse(mapped).success).toBe(true);
    });

    it('should map «qué reseñas no respondí?» without a vertical to unanswered alone', () => {
        // Act
        const mapped = mapAgentInput({ unanswered: true });

        // Assert: no vertical, so the tool reads every vertical of the owner
        expect(mapped).toEqual({ unanswered: true });
    });

    it('should map an empty input to an empty one, so every tool default applies', () => {
        expect(mapAgentInput({})).toEqual({});
    });

    it('should drop values that narrow nothing', () => {
        expect(mapAgentInput({ unanswered: false, minRating: 0, maxRating: 5, page: 1 })).toEqual(
            {}
        );
    });

    it('should keep the filters a person actually asks for', () => {
        // Act
        const mapped = mapAgentInput({
            vertical: 'venue',
            listingId: LISTING_ID,
            range: '30d',
            maxRating: 2,
            minRating: 1,
            page: 3
        });

        // Assert
        expect(mapped).toEqual({
            vertical: 'venue',
            listingId: LISTING_ID,
            since: '2026-11-11',
            maxRating: 2,
            minRating: 1,
            page: 3
        });
        expect(ListReviewsInputSchema.safeParse(mapped).success).toBe(true);
    });

    it('should refuse an invalid range and a listingId without vertical', () => {
        expect(ListReviewsAgentSchema.safeParse({ range: 'previous_month' }).success).toBe(false);
        expect(ListReviewsAgentSchema.safeParse({ listingId: LISTING_ID }).success).toBe(false);
    });
});

describe('list_reviews descriptions', () => {
    const agentDescription = listReviewsTool.agentInput?.description ?? '';

    it('should tell the agent to leave optional fields empty and to cover all verticals without one', () => {
        expect(agentDescription).toContain('leave each one out unless the person asked for it');
        expect(agentDescription).toContain(
            'Without "vertical" the result covers ALL the user\'s verticals'
        );
        expect(agentDescription).toContain('venue and experience reviews cannot be replied to');
        expect(agentDescription).not.toContain('moderationState;');
        expect(agentDescription).not.toContain('since,');
    });

    it('should answer a past period with the smallest covering range, never with a refusal', () => {
        expect(agentDescription).toContain('pass the smallest "<N>d" that reaches back');
        expect(agentDescription).toContain('each review carries its date');
        expect(agentDescription).toContain('«Reseñas recibidas»');
        expect(agentDescription).not.toContain('is not available');
        const refused = parseListReviewsRange({ range: 'previous_month', now: NOW });
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
            expect(refused.message).toContain('smallest "<N>d"');
            expect(refused.message).not.toContain('not available');
        }
    });

    it('should state that the moderation state cannot be filtered by the agent', () => {
        expect(agentDescription).toContain('The moderation state cannot be filtered here');
        expect(agentDescription).toContain('"countsByState" gives the totals per state');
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
