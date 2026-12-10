/**
 * The WhatsApp agent calls tools whose schema refuses a combination of fields
 * ("send exactly one of ...") with input a model fills ALL at once, often with
 * placeholder junk. `normalizeAgentInput` repairs it before validation, so the
 * call reaches the handler. MCP (the registry schema itself) stays strict.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { toSdkTools } from '../../../../../packages/ai-core/src/providers/adapter-mappers';
import { GetHelpInputSchema, getHelpTool } from '../../../src/mcp/tools/help/get-help';
import { listReviewsTool } from '../../../src/mcp/tools/review/list-reviews';
import { getOwnerSummaryTool } from '../../../src/mcp/tools/summary/get-owner-summary';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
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

describe('buildAgentTools: tools with exclusive input fields', () => {
    it('should reach the handler with both exclusive fields filled (fake tool)', async () => {
        // Arrange
        const handler = vi.fn(async () => ({ data: { ok: true } }));
        const tool = defineTool({
            name: 'fake_exclusive',
            title: 'Fake',
            description: 'x',
            inputSchema: z
                .object({ a: z.string().optional(), b: z.string().optional() })
                .strict()
                .superRefine((i, ctx) => {
                    if ((i.a === undefined) === (i.b === undefined)) {
                        ctx.addIssue({ code: 'custom', message: 'exactly one' });
                    }
                }),
            isWrite: false,
            emailUnverifiedOperation: 'READ_OWN',
            normalizeAgentInput: (raw) => ({ a: (raw as { a?: string }).a }),
            handler
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [tool] });

        // Act
        const parsed = built!.inputSchema.safeParse({ a: 'x', b: 'y' });
        const result = await built!.execute({ input: parsed.success ? parsed.data : {} });

        // Assert
        expect(parsed.success).toBe(true);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(result.output).toEqual({ ok: true });
    });

    it('should keep a read tool without a normalizer strict about real values', () => {
        const tool = defineTool({
            name: 'fake_plain',
            title: 'Fake',
            description: 'x',
            inputSchema: z.object({ a: z.string() }).strict(),
            isWrite: false,
            emailUnverifiedOperation: 'READ_OWN',
            handler: async () => ({ data: {} })
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [tool] });
        expect(built!.inputSchema.safeParse({ a: 'x' }).success).toBe(true);
        expect(built!.inputSchema.safeParse({ a: 'x', extra: 1 }).success).toBe(false);
        expect(built!.inputSchema.safeParse({}).success).toBe(false);
    });

    it('should leave a write tool without a normalizer on the strict schema untouched', () => {
        const tool = defineTool({
            name: 'fake_write',
            title: 'Fake',
            description: 'x',
            inputSchema: z.object({ text: z.string() }).strict(),
            isWrite: true,
            hints: { destructiveHint: false },
            emailUnverifiedOperation: 'READ_OWN',
            handler: async () => ({ data: {} })
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [tool] });
        expect(built!.inputSchema).toBe(tool.inputSchema);
    });

    it('should accept get_help input with question AND junk topicId, and keep the question', async () => {
        const [built] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getHelpTool]
        });
        const raw = { question: 'cómo publico una cabaña', topicId: 'omit', audience: 'omit' };

        expect(GetHelpInputSchema.safeParse(raw).success).toBe(false); // MCP stays strict
        const parsed = built!.inputSchema.safeParse(raw);

        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ question: 'cómo publico una cabaña' });
    });

    it('should accept get_owner_summary input with period, days and preset all filled', () => {
        const [built] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getOwnerSummaryTool]
        });
        const raw = { days: 15, period: '7d', preset: 'this_month' };

        expect(getOwnerSummaryTool.inputSchema.safeParse(raw).success).toBe(false);
        const parsed = built!.inputSchema.safeParse(raw);

        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({ preset: 'this_month' });
    });

    it('should publish the same JSON schema to the model as the original tool', () => {
        const tools = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getHelpTool, getOwnerSummaryTool]
        });
        const [help, summary] = tools;
        expect(z.toJSONSchema(help!.inputSchema, { io: 'input' })).toEqual(
            z.toJSONSchema(getHelpTool.inputSchema, { io: 'input' })
        );
        expect(z.toJSONSchema(summary!.inputSchema, { io: 'input' })).toEqual(
            z.toJSONSchema(getOwnerSummaryTool.inputSchema, { io: 'input' })
        );
    });

    it('should publish the same SDK JSON schema (the real zodSchema path) as the original tool', () => {
        const built = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getHelpTool, getOwnerSummaryTool]
        }).slice(0, 2);
        const original = [getHelpTool, getOwnerSummaryTool];
        const jsonOf = (schema: unknown) => (schema as { jsonSchema: unknown }).jsonSchema;

        const sdkBuilt = toSdkTools({ tools: built });
        const sdkOriginal = toSdkTools({
            tools: original.map((d) => ({ ...built[0]!, name: d.name, inputSchema: d.inputSchema }))
        });

        for (const def of original) {
            expect(jsonOf(sdkBuilt[def.name]!.inputSchema)).toEqual(
                jsonOf(sdkOriginal[def.name]!.inputSchema)
            );
        }
    });
});

describe('buildAgentTools: placeholder values the model invents for optional inputs', () => {
    const NIL = '00000000-0000-0000-0000-000000000000';

    it('should drop the filler of the list_reviews call seen in the staging smoke', () => {
        // Arrange: the model filled EVERY optional field, listingId with the nil UUID
        const [built] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [listReviewsTool]
        });
        const raw = {
            page: 1,
            since: '2020-01-01',
            pageSize: 20,
            vertical: 'accommodation',
            listingId: NIL,
            maxRating: 5,
            minRating: 0,
            unanswered: true,
            moderationState: 'APPROVED'
        };

        // Act
        const parsed = built!.inputSchema.safeParse(raw);

        // Assert: no listingId reaches the handler, the real filters stay
        expect(parsed.success).toBe(true);
        expect(parsed.data).not.toHaveProperty('listingId');
        expect(parsed.data).toMatchObject({ vertical: 'accommodation', unanswered: true });
    });

    it('should drop null, blank, "omit" and nil-UUID optionals on any read tool', () => {
        const tool = defineTool({
            name: 'fake_optionals',
            title: 'Fake',
            description: 'x',
            inputSchema: z
                .object({
                    q: z.string().optional(),
                    id: z.uuid().optional(),
                    n: z.number().optional(),
                    kind: z.enum(['a', 'b']).optional()
                })
                .strict(),
            isWrite: false,
            emailUnverifiedOperation: 'READ_OWN',
            handler: async () => ({ data: {} })
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [tool] });

        const parsed = built!.inputSchema.safeParse({
            q: '  ',
            id: NIL,
            n: null,
            kind: 'Omit'
        });

        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual({});
    });

    it('should keep real values and never touch a write tool input', () => {
        const write = defineTool({
            name: 'fake_write2',
            title: 'Fake',
            description: 'x',
            inputSchema: z.object({ text: z.string() }).strict(),
            isWrite: true,
            hints: { destructiveHint: false },
            emailUnverifiedOperation: 'READ_OWN',
            handler: async () => ({ data: {} })
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [write] });

        // a write's own text, even "omit", is the user's content, not a placeholder
        expect(built!.inputSchema.safeParse({ text: 'omit' }).data).toEqual({ text: 'omit' });
    });

    it('should leave the MCP list_reviews schema strict about the nil UUID', () => {
        // MCP is unchanged: validation there still sees whatever the client sent
        const parsed = listReviewsTool.inputSchema.safeParse({ listingId: NIL });
        expect(parsed.success).toBe(false); // vertical missing, proves no preprocess runs
    });
});
