/**
 * The WhatsApp agent sees `list_reviews` through its `agentInput`: no free
 * `since`, no `moderationState`, no `pageSize`. The staging smoke logged the
 * model filling every optional filter of the strict schema with invented values
 * (an invented vertical hid a venue review, an invented APPROVED hid PENDING
 * ones). MCP keeps the strict schema with every filter.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toSdkTools } from '../../../../../packages/ai-core/src/providers/adapter-mappers';
import { MCP_LIST_MAX_PAGE_SIZE } from '../../../src/mcp/tools/response-budget';
import {
    ListReviewsInputSchema,
    listReviewsTool
} from '../../../src/mcp/tools/review/list-reviews';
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

const build = () =>
    buildAgentTools({ ...channel, actor, context, definitions: [listReviewsTool] })[0]!;

/** Property names of a published JSON schema. */
const keysOf = (json: unknown): string[] =>
    Object.keys((json as { properties: Record<string, unknown> }).properties);

describe('buildAgentTools: list_reviews agent input', () => {
    it('should publish only unanswered and page to the model, and keep the MCP schema strict', () => {
        // Act
        const agentKeys = keysOf(z.toJSONSchema(build().inputSchema, { io: 'input' }));
        const sdkKeys = keysOf(
            (toSdkTools({ tools: [build()] }).list_reviews!.inputSchema as { jsonSchema: unknown })
                .jsonSchema
        );
        const mcpKeys = keysOf(z.toJSONSchema(listReviewsTool.inputSchema, { io: 'input' }));

        // Assert
        for (const keys of [agentKeys, sdkKeys]) {
            expect(keys.sort()).toEqual(['page', 'unanswered']);
        }
        expect(mcpKeys).toEqual(
            expect.arrayContaining([
                'vertical',
                'listingId',
                'since',
                'minRating',
                'maxRating',
                'moderationState',
                'pageSize'
            ])
        );
        expect(listReviewsTool.inputSchema.safeParse({ range: '7d' }).success).toBe(false);
    });

    it('should strip every filter the model invented in the staging smoke (regression)', () => {
        // Arrange
        const logged = {
            page: 1,
            since: '2024-01-01',
            range: '30d',
            pageSize: 5,
            vertical: 'accommodation',
            listingId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
            maxRating: 4,
            minRating: 2,
            unanswered: true,
            moderationState: 'APPROVED'
        };

        // Act
        const parsed = build().inputSchema.safeParse(logged);

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ unanswered: true, pageSize: MCP_LIST_MAX_PAGE_SIZE });
        expect(ListReviewsInputSchema.safeParse(parsed.data).success).toBe(true);
    });

    it('should forward only the page size for an empty call, so every vertical and state is covered', () => {
        expect(build().inputSchema.safeParse({}).data).toEqual({
            pageSize: MCP_LIST_MAX_PAGE_SIZE
        });
    });

    it('should show the agent description, not the MCP one', () => {
        expect(build().description).toBe(listReviewsTool.agentInput?.description);
        expect(build().description).not.toBe(listReviewsTool.description);
    });
});
