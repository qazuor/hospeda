import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import type { PendingActionStoreDeps } from '../../../src/whatsapp/agent/pending-action-store';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import type {
    SendWhatsAppMessageInput,
    SendWhatsAppMessageResult
} from '../../../src/whatsapp/channel/outbound-sender';

const NOW = new Date('2026-12-05T12:00:00Z');
const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const PENDING_ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';

const actor: Actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });

function fakePending() {
    const created: Array<Record<string, unknown>> = [];
    const deps: PendingActionStoreDeps = {
        pending: {
            async create(args) {
                created.push(args as unknown as Record<string, unknown>);
                return { id: PENDING_ID } as never;
            },
            async resolveOnce() {
                return null;
            }
        }
    };
    return { deps, created };
}

type SendFn = (input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>;
const sendOk: SendWhatsAppMessageResult = { ok: true, parts: [] };
const send = vi.fn<SendFn>(async () => sendOk);
const channel = { reply: { toE164: '+5493442123456', inboundId: 'in-1' }, send };

const readHandler = vi.fn();
const writeHandler = vi.fn();
const readTool = defineTool({
    name: 'fake_read',
    title: 'Fake read',
    description: 'reads',
    inputSchema: z.object({ listingId: z.uuid() }).strict(),
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    handler: readHandler
});
const writeTool = defineTool({
    name: 'update_listing_basic',
    title: 'Fake write',
    description: 'writes',
    inputSchema: z
        .object({
            vertical: z.enum(['accommodation']),
            id: z.uuid(),
            description: z.string().min(1)
        })
        .strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    handler: writeHandler
});
const LISTING = '11111111-2222-4333-8444-555555555555';
const writeInput = { vertical: 'accommodation', id: LISTING, description: 'hola' } as const;
const previewDeps = {
    readListingName: async () => ({ ok: true as const, name: 'Cabañas del Río' })
};

describe('buildAgentTools', () => {
    it('should map every registry tool without silently dropping any', () => {
        const { deps } = fakePending();
        const tools = buildAgentTools({ ...channel, actor, context, pendingDeps: deps });
        // The channel's own `get_whatsapp_usage` (HOS-2898) follows the registry tools.
        expect(tools).toHaveLength(MCP_TOOL_DEFINITIONS.length + 1);
        expect(tools.map((t) => t.name)).toEqual([
            ...MCP_TOOL_DEFINITIONS.map((d) => d.name),
            'get_whatsapp_usage'
        ]);
    });

    it('should hide tools whose permission the actor lacks', () => {
        const limited = { ...actor, permissions: [] } as unknown as Actor;
        const tools = buildAgentTools({ ...channel, actor: limited, context });
        expect(tools.length).toBeLessThan(MCP_TOOL_DEFINITIONS.length + 1);
    });

    it('should flag tools that return third-party text as untrustedOutput', () => {
        const tools = buildAgentTools({ ...channel, actor, context });
        const byName = new Map(tools.map((t) => [t.name, t]));
        expect(byName.get('get_inquiry')?.untrustedOutput).toBe(true);
        expect(byName.get('list_my_listings')?.untrustedOutput).toBe(false);
    });

    it('should never invoke a write handler and should create a pending action', async () => {
        writeHandler.mockReset();
        const { deps, created } = fakePending();
        const [tool] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [writeTool],
            previewDeps,
            now: () => NOW,
            pendingDeps: deps
        });
        const { output } = await tool!.execute({ input: writeInput });
        expect(writeHandler).not.toHaveBeenCalled();
        expect(output).toMatchObject({
            status: 'awaiting_confirmation',
            tool: 'update_listing_basic',
            pendingActionId: PENDING_ID
        });
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({
            userId: USER_ID,
            toolName: 'update_listing_basic',
            input: writeInput
        });
    });

    it('should never run any real write tool handler from a model step', async () => {
        const writes = MCP_TOOL_DEFINITIONS.filter((d) => d.isWrite);
        const spies = writes.map((d) => vi.spyOn(d, 'handler'));
        const { deps, created } = fakePending();
        const tools = buildAgentTools({
            ...channel,
            actor,
            context,
            pendingDeps: deps,
            now: () => NOW
        });
        for (const def of writes) {
            const tool = tools.find((t) => t.name === def.name)!;
            await tool.execute({ input: {} });
        }
        expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
        expect(created).toHaveLength(0); // empty input is invalid for every write tool
        for (const s of spies) s.mockRestore();
    });

    it('should strip a model-supplied confirmationToken from reply_inquiry', async () => {
        const reply = MCP_TOOL_DEFINITIONS.find((d) => d.name === 'reply_inquiry')!;
        const spy = vi.spyOn(reply, 'handler').mockResolvedValue({
            data: {
                status: 'confirmation_required',
                accommodationName: 'Cabañas del Río',
                inquiryCreatedAt: '2026-12-03T17:35:00.000Z',
                confirmationToken: 'tok-step1'
            }
        });
        const { deps, created } = fakePending();
        const tool = buildAgentTools({
            ...channel,
            actor,
            context,
            pendingDeps: deps,
            now: () => NOW
        }).find((t) => t.name === 'reply_inquiry')!;
        const { output } = await tool.execute({
            input: { inquiryId: LISTING, text: 'Hola, sí hay lugar', confirmationToken: 'forged' }
        });
        // Only the side-effect-free preview step ran, and never with the forged token.
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]?.[0].input).toEqual({
            inquiryId: LISTING,
            text: 'Hola, sí hay lugar'
        });
        expect(output).toMatchObject({ status: 'awaiting_confirmation' });
        expect(created[0]?.input).toEqual({ inquiryId: LISTING, text: 'Hola, sí hay lugar' });
        expect(created[0]?.confirmationToken).toBe('tok-step1');
        spy.mockRestore();
    });

    it('should return validation error data and no pending action for invalid input', async () => {
        const { deps, created } = fakePending();
        const [tool] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [writeTool],
            pendingDeps: deps
        });
        const { output } = await tool!.execute({ input: { listingId: 'nope' } });
        expect(output).toMatchObject({ status: 'error', code: ServiceErrorCode.VALIDATION_ERROR });
        expect(created).toHaveLength(0);
    });

    it('should answer a read of another user listing as not-found data (AC-10)', async () => {
        readHandler.mockReset();
        readHandler.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'internal detail' }
        });
        const [tool] = buildAgentTools({ ...channel, actor, context, definitions: [readTool] });
        const { output } = await tool!.execute({ input: { listingId: LISTING } });
        expect(output).toMatchObject({ status: 'error', code: ServiceErrorCode.NOT_FOUND });
        expect(JSON.stringify(output)).not.toContain('internal detail');
        expect(readHandler).toHaveBeenCalledWith(expect.objectContaining({ actor, context }));
    });

    it('should pass the refusal link and help topic to the model (AC-11)', async () => {
        const linkedTool = defineTool({
            name: 'fake_linked_read',
            title: 'Fake linked read',
            description: 'reads',
            inputSchema: z.object({ listingId: z.uuid() }).strict(),
            isWrite: false,
            emailUnverifiedOperation: 'READ_OWN',
            refusalAction: () => ({ destination: { kind: 'ownerListings', vertical: 'venue' } }),
            handler: async () => ({
                error: {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: 'x',
                    helpTopicId: 'listing-missing'
                }
            })
        });
        const [tool] = buildAgentTools({ ...channel, actor, context, definitions: [linkedTool] });
        const { output } = await tool!.execute({ input: { listingId: LISTING } });
        expect(output).toMatchObject({
            status: 'error',
            actionUrl: expect.stringMatching(/\/es\/mi-cuenta\/comercio\/$/),
            actionLabel: 'Ver mis publicaciones',
            helpTopicId: 'listing-missing'
        });
    });

    it('should add no link fields when the failure carries none', async () => {
        readHandler.mockReset();
        readHandler.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'x' }
        });
        const [tool] = buildAgentTools({ ...channel, actor, context, definitions: [readTool] });
        const { output } = await tool!.execute({ input: { listingId: LISTING } });
        expect(output).not.toHaveProperty('actionUrl');
        expect(output).not.toHaveProperty('helpTopicId');
    });

    it('should return read data as the output on success', async () => {
        readHandler.mockReset();
        readHandler.mockResolvedValue({ data: { name: 'Casa' } });
        const [tool] = buildAgentTools({ ...channel, actor, context, definitions: [readTool] });
        const { output } = await tool!.execute({ input: { listingId: LISTING } });
        expect(output).toEqual({ name: 'Casa' });
    });

    it('should report an error as data when the pending store fails', async () => {
        const deps: PendingActionStoreDeps = {
            pending: {
                async create() {
                    throw new Error('db down');
                },
                async resolveOnce() {
                    return null;
                }
            }
        };
        const [tool] = buildAgentTools({
            ...channel,
            actor,
            context,
            definitions: [writeTool],
            previewDeps,
            pendingDeps: deps
        });
        const { output } = await tool!.execute({ input: writeInput });
        expect(output).toMatchObject({ status: 'error', code: 'SERVICE_UNAVAILABLE' });
    });
    describe('confirmation message (T-035)', () => {
        const replyInput = { inquiryId: LISTING, text: "Hola, 'sí' hay lugar" };

        function stubReplyPreview() {
            const reply = MCP_TOOL_DEFINITIONS.find((d) => d.name === 'reply_inquiry')!;
            return vi.spyOn(reply, 'handler').mockResolvedValue({
                data: {
                    status: 'confirmation_required',
                    accommodationName: 'Cabañas del Río',
                    inquiryCreatedAt: '2026-12-03T17:35:00.000Z',
                    confirmationToken: 'tok-step1'
                }
            });
        }

        function replyTool(pendingDeps: PendingActionStoreDeps) {
            return buildAgentTools({
                ...channel,
                actor,
                context,
                pendingDeps,
                now: () => NOW
            }).find((t) => t.name === 'reply_inquiry')!;
        }

        it('should store the preview and send buttons carrying the pending action id (AC-8)', async () => {
            send.mockClear();
            const spy = stubReplyPreview();
            const { deps, created } = fakePending();

            await replyTool(deps).execute({ input: replyInput });

            expect(created[0]?.previewText).toContain('Cabañas del Río');
            expect(created[0]?.previewText).toContain(replyInput.text);
            // Frame and exact text are separate messages; the buttons close the preview.
            expect(send).toHaveBeenCalledTimes(3);
            const bodies = send.mock.calls.map((call) => {
                const content = call[0].content;
                return content.type === 'text' || content.type === 'buttons' ? content.body : '';
            });
            expect(bodies[1]).toBe(replyInput.text);
            expect(bodies.join('\n\n')).toBe(created[0]?.previewText);
            const sent = send.mock.calls[2]![0];
            expect(sent).toMatchObject({ kind: 'confirmation', userId: USER_ID });
            expect(sent.content).toMatchObject({
                type: 'buttons',
                body: bodies[2],
                buttons: [
                    { id: `wa_send:${PENDING_ID}`, title: 'Enviar' },
                    { id: `wa_cancel:${PENDING_ID}`, title: 'Cancelar' }
                ]
            });
            spy.mockRestore();
        });

        it('should create the pending action before sending the buttons', async () => {
            send.mockClear();
            const spy = stubReplyPreview();
            const order: string[] = [];
            const deps: PendingActionStoreDeps = {
                pending: {
                    async create() {
                        order.push('create');
                        return { id: PENDING_ID } as never;
                    },
                    async resolveOnce() {
                        return null;
                    }
                }
            };
            send.mockImplementationOnce(async () => {
                order.push('send');
                return sendOk;
            });

            await replyTool(deps).execute({ input: replyInput });

            expect(order).toEqual(['create', 'send']);
            spy.mockRestore();
        });

        it('should report a rejected preview, store nothing and send no buttons (AC-9)', async () => {
            send.mockClear();
            const reply = MCP_TOOL_DEFINITIONS.find((d) => d.name === 'reply_inquiry')!;
            const spy = vi.spyOn(reply, 'handler').mockResolvedValue({
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'blocked',
                    reason: 'MESSAGE_CONTENT_BLOCKED'
                }
            });
            const { deps, created } = fakePending();

            const { output } = await replyTool(deps).execute({ input: replyInput });

            expect(output).toMatchObject({ status: 'error' });
            expect(created).toHaveLength(0);
            expect(send).not.toHaveBeenCalled();
            spy.mockRestore();
        });

        it('should discard the pending action and say nothing was done when the buttons fail', async () => {
            const spy = stubReplyPreview();
            const resolved: Array<Record<string, unknown>> = [];
            const deps: PendingActionStoreDeps = {
                pending: {
                    async create() {
                        return { id: PENDING_ID } as never;
                    },
                    async resolveOnce(args) {
                        resolved.push(args as unknown as Record<string, unknown>);
                        return null;
                    }
                }
            };
            send.mockResolvedValueOnce({
                ok: false,
                error: { code: 'window_closed', message: 'closed' },
                sentParts: 0
            });

            const { output } = await replyTool(deps).execute({ input: replyInput });

            expect(output).toMatchObject({ status: 'error', code: 'SERVICE_UNAVAILABLE' });
            expect(resolved).toEqual([
                expect.objectContaining({ id: PENDING_ID, userId: USER_ID, resolution: 'failed' })
            ]);
            spy.mockRestore();
        });
    });
});
