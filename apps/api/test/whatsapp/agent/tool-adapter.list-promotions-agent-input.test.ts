/**
 * The WhatsApp agent sees `list_promotions` through its `agentInput`: no
 * `pageSize`, and every input empty unless the person asked for it. The staging
 * smoke logged one call per listing the model picked, which skipped a listing
 * with an active promotion. MCP keeps the strict schema.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toSdkTools } from '../../../../../packages/ai-core/src/providers/adapter-mappers';
import {
    ListPromotionsInputSchema,
    listPromotionsTool
} from '../../../src/mcp/tools/promotion/list-promotions';
import { MCP_LIST_MAX_PAGE_SIZE } from '../../../src/mcp/tools/response-budget';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';

const actor = {
    id: '8d0e1f0c-1111-4222-8333-944455556666',
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });
const channel = { reply: { toE164: '+5493442123456', inboundId: 'in-1' }, send: vi.fn() };
const LISTING_ID = 'b1111111-1111-4111-8111-111111111111';

const build = () =>
    buildAgentTools({ ...channel, actor, context, definitions: [listPromotionsTool] })[0]!;

/** Property names of a published JSON schema. */
const keysOf = (json: unknown): string[] =>
    Object.keys((json as { properties: Record<string, unknown> }).properties);

describe('buildAgentTools: list_promotions agent input', () => {
    it('should publish only page to the model, and keep the MCP schema with every filter', () => {
        // Act
        const agentKeys = keysOf(z.toJSONSchema(build().inputSchema, { io: 'input' }));
        const sdkKeys = keysOf(
            (
                toSdkTools({ tools: [build()] }).list_promotions!.inputSchema as {
                    jsonSchema: unknown;
                }
            ).jsonSchema
        );
        const mcpKeys = keysOf(z.toJSONSchema(listPromotionsTool.inputSchema, { io: 'input' }));

        // Assert
        for (const keys of [agentKeys, sdkKeys]) {
            expect(keys).toEqual(['page']);
        }
        expect(mcpKeys.sort()).toEqual(['listingId', 'page', 'pageSize', 'status', 'vertical']);
    });

    it('should strip the filters the model invented in the staging smoke (regression)', () => {
        // Arrange: invented values nobody asked for, one of them an all-f placeholder id
        const logged = {
            page: 1,
            status: 'active',
            pageSize: 5,
            vertical: 'venue',
            listingId: LISTING_ID
        };

        // Act
        const parsed = build().inputSchema.safeParse(logged);

        // Assert: nothing narrows the query; only the maximum page size is added
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ status: 'all', pageSize: MCP_LIST_MAX_PAGE_SIZE });
        expect(ListPromotionsInputSchema.safeParse(parsed.data).success).toBe(true);
    });

    it('should strip an all-f listingId without needing a vertical', () => {
        // Act
        const parsed = build().inputSchema.safeParse({
            listingId: 'ffffffff-ffff-ffff-ffff-ffffffffffff'
        });

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ status: 'all', pageSize: MCP_LIST_MAX_PAGE_SIZE });
    });

    it('should forward only a later page', () => {
        expect(build().inputSchema.safeParse({ page: 2 }).data).toEqual({
            status: 'all',
            page: 2,
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
    });

    it('should show the agent description, not the MCP one', () => {
        expect(build().description).toBe(listPromotionsTool.agentInput?.description);
        expect(build().description).not.toBe(listPromotionsTool.description);
    });
});
