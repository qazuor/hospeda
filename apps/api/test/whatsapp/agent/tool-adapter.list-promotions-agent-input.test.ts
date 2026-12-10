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
    it('should publish a model-visible schema without pageSize, and keep the MCP one strict', () => {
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
            expect(keys).not.toContain('pageSize');
            expect(keys.sort()).toEqual(['listingId', 'page', 'status', 'vertical']);
        }
        expect(mcpKeys).toContain('pageSize');
    });

    it('should not forward the fillers of the staging smoke input (regression)', () => {
        // Arrange: the second per-listing call logged for «tengo promociones activas?»
        const logged = {
            page: 1,
            status: 'active',
            pageSize: 20,
            vertical: 'venue',
            listingId: LISTING_ID
        };

        // Act
        const parsed = build().inputSchema.safeParse(logged);

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ vertical: 'venue', listingId: LISTING_ID });
        expect(ListPromotionsInputSchema.safeParse(parsed.data).success).toBe(true);
    });

    it('should forward nothing for the general question, so every listing is covered', () => {
        // Act
        const parsed = build().inputSchema.safeParse({ status: 'active', page: 1 });

        // Assert
        expect(parsed.data).toEqual({});
    });

    it('should drop placeholder listing and vertical values', () => {
        // Act
        const parsed = build().inputSchema.safeParse({
            vertical: 'omit',
            listingId: '00000000-0000-0000-0000-000000000000',
            status: 'paused'
        });

        // Assert
        expect(parsed.data).toEqual({ status: 'paused' });
    });

    it('should show the agent description, not the MCP one', () => {
        expect(build().description).toBe(listPromotionsTool.agentInput?.description);
        expect(build().description).not.toBe(listPromotionsTool.description);
    });
});
