/**
 * Tests for the refused-redirect log (HOS-2184): what lands in the log when
 * the MCP OAuth allowlist refuses a client, and how attacker input is bounded.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { loggerMock } = vi.hoisted(() => ({
    loggerMock: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../../src/utils/logger', () => ({ apiLogger: loggerMock }));

import { logRefusedMcpRedirect } from '../../src/lib/auth-mcp-redirect-log';

describe('logRefusedMcpRedirect', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('logs the stage, the refused URIs and the client name', () => {
        // Arrange
        const redirectUris = ['https://chat.mistral.ai/oauth/callback'];

        // Act
        logRefusedMcpRedirect({ stage: 'registration', redirectUris, clientName: 'Le Chat' });

        // Assert
        expect(loggerMock.warn).toHaveBeenCalledTimes(1);
        expect(loggerMock.warn).toHaveBeenCalledWith(
            {
                stage: 'registration',
                redirectUris: ['https://chat.mistral.ai/oauth/callback'],
                redirectUriCount: 1,
                clientName: 'Le Chat'
            },
            '[mcp-oauth] redirect URI refused by the allowlist'
        );
    });

    it('bounds attacker input: count, length and non-string entries', () => {
        // Arrange
        const long = `https://evil.example/${'a'.repeat(1000)}`;
        const redirectUris: unknown[] = [long, 42, ...Array.from({ length: 20 }, () => 'x')];

        // Act
        logRefusedMcpRedirect({ stage: 'authorize', redirectUris });

        // Assert
        const [fields] = loggerMock.warn.mock.calls[0] as [
            { redirectUris: string[]; redirectUriCount: number; clientName?: string }
        ];
        expect(fields.redirectUris).toHaveLength(10);
        expect(fields.redirectUris[0]).toHaveLength(300);
        expect(fields.redirectUris[1]).toBe('<number>');
        expect(fields.redirectUriCount).toBe(22);
        expect(fields.clientName).toBeUndefined();
    });
});
