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

describe('ListPromotionsAgentSchema + toListPromotionsInput', () => {
    it('should drop the fillers of the staging smoke input (regression)', () => {
        // Arrange: one of the per-listing calls logged for «tengo promociones activas?»
        const logged = {
            page: 1,
            status: 'active',
            pageSize: 20,
            vertical: 'accommodation',
            listingId: EL_CEIBO_ID
        };

        // Act
        const mapped = mapAgentInput(logged);

        // Assert: page, status and pageSize are fillers; a real listingId cannot be
        // told apart from a named one, so the description is what keeps it out.
        expect(mapped).toEqual({ vertical: 'accommodation', listingId: EL_CEIBO_ID });
        expect(ListPromotionsInputSchema.safeParse(mapped).success).toBe(true);
    });

    it('should map the general question to an empty input: every listing, active only', () => {
        // Act
        const mapped = mapAgentInput({ status: 'active', page: 1, pageSize: 20 });

        // Assert
        expect(mapped).toEqual({});
        expect(ListPromotionsInputSchema.parse(mapped)).toMatchObject({ status: 'active' });
    });

    it('should keep a status the person asked for and a later page', () => {
        expect(mapAgentInput({ status: 'paused', page: 2 })).toEqual({ status: 'paused', page: 2 });
        expect(mapAgentInput({ status: 'ended' })).toEqual({ status: 'ended' });
    });

    it('should refuse a listingId without vertical and an unknown status', () => {
        expect(ListPromotionsAgentSchema.safeParse({ listingId: EL_CEIBO_ID }).success).toBe(false);
        expect(ListPromotionsAgentSchema.safeParse({ status: 'vencidas' }).success).toBe(false);
    });
});

describe('list_promotions descriptions', () => {
    const agentDescription = listPromotionsTool.agentInput?.description ?? '';

    it('should tell the agent to make ONE call without listingId for a general question', () => {
        expect(agentDescription).toContain(
            "ONE call without listingId and without vertical covers ALL the user's listings"
        );
        expect(agentDescription).toContain('never call once per listing');
        expect(agentDescription).toContain('only when the person names one specific listing');
        expect(agentDescription).toContain('Leave "status" out for the active promotions');
        expect(agentDescription).not.toContain('Take vertical and listingId from list_my_listings');
        expect(agentDescription).not.toContain('pageSize');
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
