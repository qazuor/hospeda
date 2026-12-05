import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import type { PendingActionStoreDeps } from '../../../src/whatsapp/agent/pending-action-store';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';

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
    name: 'fake_write',
    title: 'Fake write',
    description: 'writes',
    inputSchema: z.object({ listingId: z.uuid(), text: z.string().min(1) }).strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    handler: writeHandler
});
const LISTING = '11111111-2222-4333-8444-555555555555';

describe('buildAgentTools', () => {
    it('should map every registry tool without silently dropping any', () => {
        const { deps } = fakePending();
        const tools = buildAgentTools({ actor, context, pendingDeps: deps });
        expect(tools).toHaveLength(MCP_TOOL_DEFINITIONS.length);
        expect(tools.map((t) => t.name)).toEqual(MCP_TOOL_DEFINITIONS.map((d) => d.name));
    });

    it('should hide tools whose permission the actor lacks', () => {
        const limited = { ...actor, permissions: [] } as unknown as Actor;
        const tools = buildAgentTools({ actor: limited, context });
        expect(tools.length).toBeLessThan(MCP_TOOL_DEFINITIONS.length);
    });

    it('should flag tools that return third-party text as untrustedOutput', () => {
        const tools = buildAgentTools({ actor, context });
        const byName = new Map(tools.map((t) => [t.name, t]));
        expect(byName.get('get_inquiry')?.untrustedOutput).toBe(true);
        expect(byName.get('list_my_listings')?.untrustedOutput).toBe(false);
    });

    it('should never invoke a write handler and should create a pending action', async () => {
        writeHandler.mockReset();
        const { deps, created } = fakePending();
        const [tool] = buildAgentTools({
            actor,
            context,
            definitions: [writeTool],
            now: () => NOW,
            pendingDeps: deps
        });
        const { output } = await tool!.execute({ input: { listingId: LISTING, text: 'hola' } });
        expect(writeHandler).not.toHaveBeenCalled();
        expect(output).toMatchObject({
            status: 'awaiting_confirmation',
            tool: 'fake_write',
            pendingActionId: PENDING_ID
        });
        expect(created).toHaveLength(1);
        expect(created[0]).toMatchObject({
            userId: USER_ID,
            toolName: 'fake_write',
            input: { listingId: LISTING, text: 'hola' }
        });
    });

    it('should never run any real write tool handler from a model step', async () => {
        const writes = MCP_TOOL_DEFINITIONS.filter((d) => d.isWrite);
        const spies = writes.map((d) => vi.spyOn(d, 'handler'));
        const { deps, created } = fakePending();
        const tools = buildAgentTools({ actor, context, pendingDeps: deps, now: () => NOW });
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
        const spy = vi.spyOn(reply, 'handler');
        const { deps, created } = fakePending();
        const tool = buildAgentTools({ actor, context, pendingDeps: deps, now: () => NOW }).find(
            (t) => t.name === 'reply_inquiry'
        )!;
        const { output } = await tool.execute({
            input: { inquiryId: LISTING, text: 'Hola, sí hay lugar', confirmationToken: 'forged' }
        });
        expect(spy).not.toHaveBeenCalled();
        expect(output).toMatchObject({ status: 'awaiting_confirmation' });
        expect(created[0]?.input).toEqual({ inquiryId: LISTING, text: 'Hola, sí hay lugar' });
        expect(created[0]?.confirmationToken).toBeNull();
        spy.mockRestore();
    });

    it('should return validation error data and no pending action for invalid input', async () => {
        const { deps, created } = fakePending();
        const [tool] = buildAgentTools({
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
        const [tool] = buildAgentTools({ actor, context, definitions: [readTool] });
        const { output } = await tool!.execute({ input: { listingId: LISTING } });
        expect(output).toMatchObject({ status: 'error', code: ServiceErrorCode.NOT_FOUND });
        expect(JSON.stringify(output)).not.toContain('internal detail');
        expect(readHandler).toHaveBeenCalledWith(expect.objectContaining({ actor, context }));
    });

    it('should return read data as the output on success', async () => {
        readHandler.mockReset();
        readHandler.mockResolvedValue({ data: { name: 'Casa' } });
        const [tool] = buildAgentTools({ actor, context, definitions: [readTool] });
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
            actor,
            context,
            definitions: [writeTool],
            pendingDeps: deps
        });
        const { output } = await tool!.execute({ input: { listingId: LISTING, text: 'x' } });
        expect(output).toMatchObject({ status: 'error', code: 'SERVICE_UNAVAILABLE' });
    });
});
