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

    it('should keep every strict filter in the MCP description', () => {
        expect(listReviewsTool.description).toContain(
            'Filters: vertical, listingId (needs vertical), minRating, maxRating, since, moderationState'
        );
        expect(listReviewsTool.description).not.toContain('"range"');
    });
});
