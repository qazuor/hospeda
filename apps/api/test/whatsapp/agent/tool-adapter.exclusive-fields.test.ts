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

    describe('get_owner_summary: a single range field for the model', () => {
        const build = () =>
            buildAgentTools({ ...channel, actor, context, definitions: [getOwnerSummaryTool] })[0]!;

        it.each([
            ['15d', { days: 15 }],
            ['this_month', { preset: 'this_month' }],
            ['last_month', { preset: 'previous_month' }],
            ['7d', { period: '7d' }],
            ['30d', { period: '30d' }]
        ])('should translate range %j into exactly one real field', (range, expected) => {
            const parsed = build().inputSchema.safeParse({ range });

            expect(parsed.success).toBe(true);
            expect(parsed.data).toEqual(expected);
            expect(getOwnerSummaryTool.inputSchema.safeParse(parsed.data).success).toBe(true);
        });

        it('should reach the handler of the staging smoke as {days:15} (regression)', () => {
            // The model asked for "los últimos 15 días" used to send days+period+preset
            // and the precedence turned it into this_month. With one field there is no conflict.
            const parsed = build().inputSchema.safeParse({ range: '15d' });
            expect(parsed.data).toEqual({ days: 15 });
        });

        it('should ignore a placeholder range and fall back to the default input', () => {
            expect(build().inputSchema.safeParse({ range: 'omit' }).data).toEqual({});
        });

        it('should refuse an invalid range with a message the model can retry on', () => {
            const parsed = build().inputSchema.safeParse({ range: '500d' });

            expect(parsed.success).toBe(false);
            expect(parsed.error?.issues[0]?.message).toContain('N from 1 to');
        });

        it('should refuse the real fields: the model is not shown them', () => {
            expect(build().inputSchema.safeParse({ days: 15, period: '7d' }).success).toBe(false);
        });

        it('should publish a JSON schema with only range, and keep the MCP schema strict', () => {
            const json = z.toJSONSchema(build().inputSchema, { io: 'input' }) as {
                properties: Record<string, unknown>;
            };
            expect(Object.keys(json.properties)).toEqual(['range']);
            expect(build().description).toContain('"range"');
            expect(build().description).not.toContain('"preset" (this_month');

            const mcp = z.toJSONSchema(getOwnerSummaryTool.inputSchema, { io: 'input' }) as {
                properties: Record<string, unknown>;
            };
            expect(Object.keys(mcp.properties)).toEqual(['period', 'days', 'preset']);
            expect(getOwnerSummaryTool.description).toContain('"preset" (this_month');
            expect(
                getOwnerSummaryTool.inputSchema.safeParse({ days: 15, period: '7d' }).success
            ).toBe(false);
        });
    });

    it('should publish the same JSON schema to the model as the original tool (get_help)', () => {
        const [help] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getHelpTool]
        });
        expect(z.toJSONSchema(help!.inputSchema, { io: 'input' })).toEqual(
            z.toJSONSchema(getHelpTool.inputSchema, { io: 'input' })
        );
    });

    it('should publish the SDK JSON schema (the real zodSchema path) with only range for the summary', () => {
        const built = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [getHelpTool, getOwnerSummaryTool]
        }).slice(0, 2);
        const jsonOf = (schema: unknown) => (schema as { jsonSchema: unknown }).jsonSchema;

        const sdkBuilt = toSdkTools({ tools: built });

        expect(
            Object.keys(
                (jsonOf(sdkBuilt.get_owner_summary!.inputSchema) as { properties: object })
                    .properties
            )
        ).toEqual(['range']);
        expect(jsonOf(sdkBuilt.get_help!.inputSchema)).toEqual(
            jsonOf(
                toSdkTools({
                    tools: [{ ...built[0]!, inputSchema: getHelpTool.inputSchema }]
                }).get_help!.inputSchema
            )
        );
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

        // Assert: the agent sees no filter but unanswered, so the invented ones are gone
        expect(parsed.success).toBe(true);
        expect(parsed.data).not.toHaveProperty('listingId');
        expect(parsed.data).not.toHaveProperty('vertical');
        expect(parsed.data).toMatchObject({ unanswered: true });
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

    it.each([
        'ffffffff-ffff-ffff-ffff-ffffffffffff',
        'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF',
        '  ffffffff-ffff-ffff-ffff-ffffffffffff  '
    ])('should drop the all-f UUID %j like the nil one', (value) => {
        const tool = defineTool({
            name: 'fake_max_uuid',
            title: 'Fake',
            description: 'x',
            inputSchema: z.object({ id: z.uuid().optional() }).strict(),
            isWrite: false,
            emailUnverifiedOperation: 'READ_OWN',
            handler: async () => ({ data: {} })
        });
        const [built] = buildAgentTools({ ...channel, actor, context, definitions: [tool] });

        const parsed = built!.inputSchema.safeParse({ id: value });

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
