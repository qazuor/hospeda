/**
 * HOS-2185 T-031: `executeTool` serves the WhatsApp channel like MCP — same
 * authorization steps, the handler sees `channel: 'whatsapp'`.
 *
 * @module test/mcp/tools/run-tool.whatsapp-channel
 */

import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}));

import { executeTool } from '../../../src/mcp/tools/run-tool';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';

const actor = {
    id: '5b0c8f7e-2a43-4c1e-9d4f-0a6b2c9e1f11',
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

describe('executeTool on the whatsapp channel', () => {
    it('runs a read tool and hands the handler the whatsapp context', async () => {
        // Arrange
        const handler = vi.fn(async () => ({ data: { views: 42 } }));
        const definition = defineTool({
            name: 'probe_read',
            title: 'Probe',
            description: 'Probe',
            inputSchema: z.object({ listingId: z.string() }).strict(),
            handler,
            isWrite: false as const
        });

        // Act
        const outcome = await executeTool({
            definition,
            actor,
            input: { listingId: 'l-1' },
            context: buildWhatsAppToolContext({ locale: 'es' })
        });

        // Assert
        expect(outcome).toMatchObject({ ok: true });
        expect(handler).toHaveBeenCalledWith(
            expect.objectContaining({
                context: expect.objectContaining({
                    channel: 'whatsapp',
                    clientId: 'channel:whatsapp'
                })
            })
        );
    });
});
