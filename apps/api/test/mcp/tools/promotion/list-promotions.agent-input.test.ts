/**
 * `list_promotions` agent input: the contract the WhatsApp agent sees instead of
 * the strict MCP schema. Asked «tengo promociones activas?», the model called
 * the tool once per listing it picked and skipped the owner's other listing, so
 * an active promotion was missing (staging, 2026-12-09 and 2026-12-10). The
 * agent is told one call without listingId covers every listing, and values
 * that narrow nothing map to absent.
 *
 * @module test/mcp/tools/promotion/list-promotions.agent-input
 */

import { describe, expect, it } from 'vitest';
import {
    ListPromotionsInputSchema,
    listPromotionsTool
} from '../../../../src/mcp/tools/promotion/list-promotions';
import {
    ListPromotionsAgentSchema,
    toListPromotionsInput
} from '../../../../src/mcp/tools/promotion/list-promotions-agent-input';
import { readPromotionScopes } from '../../../../src/mcp/tools/promotion/promotion-reader';
import { MCP_LIST_MAX_PAGE_SIZE } from '../../../../src/mcp/tools/response-budget';

/** The verticals that have promotions, computed as the tool did before the agent contract. */
function describeScopeVerticals(): string {
    return [...new Set(Object.values(readPromotionScopes()).map((scope) => scope.vertical))].join(
        ' or '
    );
}

/** The MCP description exactly as `list_promotions` had it before the agent contract (origin/staging 661ff65bc7). */
const MCP_DESCRIPTION_BEFORE_AGENT_INPUT = `Lists the promotions the connected Hospeda user created for their listings, paginated (pageSize up to ${MCP_LIST_MAX_PAGE_SIZE}). By default only the active ones; use "status" (active, scheduled, paused, draft, ended, all) to see the others, and "countsByStatus" to say how many there are in each state. "Active" means published and in force: it does NOT mean every tourist sees it. A free tourist sees only a selection of the "audience: all" promotions and the "audience: vip" ones (only for VIP tourists) are locked for them, so never promise visibility. Per promotion: id, vertical, "appliesTo" (one listing, with its name, or all the user's listings of that vertical), title, description, "benefit" (percentage 1 to 100; fixed in cents, format it yourself; free_night; or a special_offer text), minNights (null when none), validFrom, validUntil (null = no end), "window" (a promotion may be in force only in a weekly window: weekdays 0=Sunday to 6=Saturday with a start and end time; null = all period), audience, status, "pausedByPlan" (true when it was paused because the user's plan stopped including the "Solo VIP" option: say so and give the link) and redemptions. "description" may be an excerpt: when "textTruncated" is true it was cut. Filters: vertical (${describeScopeVerticals()}), listingId (needs vertical; includes the promotions that apply to all listings of its vertical). A vertical without promotions is refused. If "incomplete" is true the result may be partial: tell the user. This tool cannot create, edit, pause or delete a promotion: the "action" link opens the panel where the user does it. Take vertical and listingId from list_my_listings. Always answer in Spanish and give the link.`;

const EL_CEIBO_ID = 'a1111111-1111-4111-8111-111111111111';

/** Parses with the agent schema, then maps, as the WhatsApp adapter does. */
function mapAgentInput(raw: Record<string, unknown>): Record<string, unknown> {
    return toListPromotionsInput({ parsed: ListPromotionsAgentSchema.parse(raw) });
}

const INVENTED_FILTERS = {
    vertical: 'accommodation',
    listingId: EL_CEIBO_ID,
    status: 'paused',
    pageSize: 3
};

describe('ListPromotionsAgentSchema + toListPromotionsInput', () => {
    it.each(Object.entries(INVENTED_FILTERS))('should strip the invented %s', (key, value) => {
        // Act
        const parsed = ListPromotionsAgentSchema.parse({ [key]: value });
        const mapped = mapAgentInput({ [key]: value });

        // Assert
        expect(parsed).toEqual({});
        expect(mapped).toEqual({ status: 'all', pageSize: MCP_LIST_MAX_PAGE_SIZE });
        expect(ListPromotionsInputSchema.parse(mapped)).toMatchObject({ status: 'all' });
    });

    it('should map the staging smoke input to every listing and every status (regression)', () => {
        // Arrange: one of the per-listing calls logged for «tengo promociones activas?»
        const logged = { page: 1, ...INVENTED_FILTERS };

        // Act / Assert
        expect(mapAgentInput(logged)).toEqual({ status: 'all', pageSize: MCP_LIST_MAX_PAGE_SIZE });
    });

    it('should not refuse a listingId without vertical: it is stripped, not validated', () => {
        expect(ListPromotionsAgentSchema.safeParse({ listingId: EL_CEIBO_ID }).success).toBe(true);
    });

    it('should always request status all for the agent path (regression)', () => {
        // Arrange / Act: the model never sends a status; paused and expired must be listable
        const mapped = mapAgentInput({});

        // Assert
        expect(mapped.status).toBe('all');
    });

    it('should keep a later page', () => {
        expect(mapAgentInput({ page: 2 })).toEqual({
            status: 'all',
            page: 2,
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
    });

    it('should keep every filter in the MCP schema, unchanged', () => {
        const parsed = ListPromotionsInputSchema.safeParse({
            vertical: 'accommodation',
            listingId: EL_CEIBO_ID,
            status: 'paused',
            pageSize: 5
        });
        expect(parsed.success).toBe(true);
        expect(parsed.data).toMatchObject({
            status: 'paused',
            pageSize: 5,
            listingId: EL_CEIBO_ID
        });
    });
});

describe('list_promotions descriptions', () => {
    const agentDescription = listPromotionsTool.agentInput?.description ?? '';

    it('should tell the agent there is no filter and that ONE call covers everything', () => {
        expect(agentDescription).toContain('there is NO filter by listing, vertical or status');
        expect(agentDescription).toContain(
            "promotions, of EVERY status, of ALL the user's listings"
        );
        expect(agentDescription).toContain('by default mention only the active ones');
        expect(agentDescription).toContain('choose those promotions from the result yourself');
    });

    it('should tell the agent to fetch the next page when active ones are still missing (regression)', () => {
        expect(agentDescription).toContain(
            'If "countsByStatus.active" is greater than the number of active items you received and "hasMore" is true, call again with the next page before answering'
        );
        expect(listPromotionsTool.description).not.toContain('countsByStatus.active');
    });

    it.each([
        'pageSize',
        'Take vertical and listingId',
        'Pass "vertical"',
        '"listingId" (with its vertical',
        'Leave "status" out'
    ])('should not offer the removed parameter %j to the agent', (text) => {
        expect(agentDescription).not.toContain(text);
    });

    it('should keep the MCP description byte-identical to the one before the agent contract', () => {
        expect(listPromotionsTool.description).toBe(MCP_DESCRIPTION_BEFORE_AGENT_INPUT);
    });

    it('should keep the MCP description with every filter', () => {
        expect(listPromotionsTool.description).toContain('paginated (pageSize up to');
        expect(listPromotionsTool.description).toContain(
            'Take vertical and listingId from list_my_listings'
        );
        expect(listPromotionsTool.description).not.toContain('ONE call');
    });
});
