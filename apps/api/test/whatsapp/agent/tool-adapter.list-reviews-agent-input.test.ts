/**
 * The WhatsApp agent sees `list_reviews` through its `agentInput`: no free
 * `since`, no `moderationState`, no `pageSize`. The staging smoke logged the
 * model filling every optional filter of the strict schema with invented values
 * (an invented vertical hid a venue review, an invented APPROVED hid PENDING
 * ones). MCP keeps the strict schema with every filter.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toSdkTools } from '../../../../../packages/ai-core/src/providers/adapter-mappers';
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
    beforeEach(() => {
        // 2026-12-10 10:00 in Argentina, for the range mapping.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-10T13:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('should publish a model-visible schema with no since, moderationState or pageSize', () => {
        // Act
        const agentKeys = keysOf(z.toJSONSchema(build().inputSchema, { io: 'input' }));
        const sdkKeys = keysOf(
            (toSdkTools({ tools: [build()] }).list_reviews!.inputSchema as { jsonSchema: unknown })
                .jsonSchema
        );

        // Assert
        for (const keys of [agentKeys, sdkKeys]) {
            expect(keys).not.toContain('since');
            expect(keys).not.toContain('moderationState');
            expect(keys).not.toContain('pageSize');
            expect(keys).toEqual(
                expect.arrayContaining(['unanswered', 'vertical', 'listingId', 'range', 'page'])
            );
        }
    });

    it('should keep the MCP schema strict, with every filter', () => {
        // Act
        const mcpKeys = keysOf(z.toJSONSchema(listReviewsTool.inputSchema, { io: 'input' }));

        // Assert
        expect(mcpKeys).toEqual(expect.arrayContaining(['since', 'moderationState', 'pageSize']));
        expect(listReviewsTool.inputSchema.safeParse({ range: '7d' }).success).toBe(false);
    });

    it('should not forward the fillers of the staging smoke input (regression)', () => {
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
        const parsed = build().inputSchema.safeParse(logged);

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ unanswered: true, vertical: 'accommodation' });
        expect(ListReviewsInputSchema.safeParse(parsed.data).success).toBe(true);
    });

    it('should forward nothing for an empty call, so the tool covers every vertical and state', () => {
        // Act
        const parsed = build().inputSchema.safeParse({});

        // Assert
        expect(parsed.data).toEqual({});
    });

    it('should translate a range into a since day and drop placeholders', () => {
        // Act
        const parsed = build().inputSchema.safeParse({
            range: '7d',
            vertical: 'omit',
            listingId: '00000000-0000-0000-0000-000000000000'
        });

        // Assert
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ since: '2026-12-04' });
    });

    it('should refuse an invalid range with a message the model can retry on', () => {
        // Act
        const parsed = build().inputSchema.safeParse({ range: 'previous_month' });

        // Assert
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues[0]?.message).toContain('range');
    });

    it('should show the agent description, not the MCP one', () => {
        // Assert
        expect(build().description).toBe(listReviewsTool.agentInput?.description);
        expect(build().description).not.toBe(listReviewsTool.description);
    });
});
