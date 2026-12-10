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

    it('should keep the MCP description with every filter', () => {
        expect(listPromotionsTool.description).toContain('Paginated (pageSize up to');
        expect(listPromotionsTool.description).toContain(
            'Take vertical and listingId from list_my_listings'
        );
        expect(listPromotionsTool.description).not.toContain('ONE call');
    });
});
