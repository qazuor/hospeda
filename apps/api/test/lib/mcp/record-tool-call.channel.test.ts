/**
 * HOS-2185 T-031: a tool call from the WhatsApp channel is audited with its
 * channel; MCP rows keep their existing shape.
 *
 * @module test/lib/mcp/record-tool-call.channel
 */

const { mockAuditLog } = vi.hoisted(() => ({ mockAuditLog: vi.fn() }));

vi.mock('../../../src/utils/audit-logger', () => ({
    AuditEventType: { MCP_TOOL_CALL: 'mcp.tool.call' },
    auditLog: mockAuditLog
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}));

import { recordMcpToolCall } from '../../../src/lib/mcp/record-tool-call';
import { WHATSAPP_TOOL_CLIENT_ID } from '../../../src/whatsapp/agent/channel-context';

const actor = { id: '11111111-1111-4111-8111-111111111111' };

describe('recordMcpToolCall channel', () => {
    beforeEach(() => {
        mockAuditLog.mockReset();
    });

    it('records channel whatsapp in details, next to the tool extras', () => {
        // Act
        recordMcpToolCall({
            actor,
            mcpAuth: { clientId: WHATSAPP_TOOL_CLIENT_ID },
            channel: 'whatsapp',
            tool: 'get_listing_stats',
            isWrite: false,
            outcome: 'success',
            details: { step: 'preview' }
        });

        // Assert
        expect(mockAuditLog).toHaveBeenCalledWith(
            expect.objectContaining({
                clientId: WHATSAPP_TOOL_CLIENT_ID,
                details: { step: 'preview', channel: 'whatsapp' }
            })
        );
    });

    it('leaves MCP rows without a channel field (unchanged shape)', () => {
        // Act
        recordMcpToolCall({
            actor,
            mcpAuth: { clientId: 'https://client.example/meta.json' },
            channel: 'mcp',
            tool: 'get_listing',
            isWrite: false,
            outcome: 'success'
        });

        // Assert
        const payload = mockAuditLog.mock.calls[0]?.[0];
        expect(payload).not.toHaveProperty('details');
        expect(payload).not.toHaveProperty('channel');
    });
});
