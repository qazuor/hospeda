/**
 * HOS-2247 — the MCP client capability log: what is extracted from
 * `initialize` / `server/discover`, what is dropped, and that nothing outside
 * the allowed fields reaches the log line.
 */

import {
    CLIENT_CAPABILITIES_META_KEY,
    CLIENT_INFO_META_KEY,
    PROTOCOL_VERSION_META_KEY
} from '@modelcontextprotocol/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockInfo } = vi.hoisted(() => ({ mockInfo: vi.fn() }));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { error: vi.fn(), info: mockInfo, warn: vi.fn(), debug: vi.fn() }
}));

import {
    extractMcpClientRecord,
    MCP_CLIENT_LOG_MESSAGE,
    withMcpClientLog
} from '../../../src/lib/mcp/client-capabilities';

const ALLOWED_KEYS = [
    'capabilityKeys',
    'clientName',
    'clientVersion',
    'elicitation',
    'elicitationModes',
    'protocolVersion',
    'roots',
    'sampling'
];

const initialize = ({
    capabilities = {},
    clientInfo = { name: 'claude-ai', version: '0.1.0' }
}: {
    readonly capabilities?: unknown;
    readonly clientInfo?: unknown;
} = {}) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities, clientInfo }
});

const post = (body: string) =>
    new Request('https://api.test/mcp', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-token', 'user-agent': 'secret-agent' },
        body
    });

const sse = (message: unknown) =>
    new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
        headers: { 'content-type': 'text/event-stream' }
    });

const okResult = () => sse({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } });

/** Waits for the detached log and returns the logged JSON. */
async function loggedEntry(): Promise<Record<string, unknown>> {
    await vi.waitFor(() => expect(mockInfo).toHaveBeenCalledTimes(1));
    const line = mockInfo.mock.calls[0]?.[0] as string;
    expect(line.startsWith(`${MCP_CLIENT_LOG_MESSAGE} {`)).toBe(true);
    return JSON.parse(line.slice(MCP_CLIENT_LOG_MESSAGE.length + 1)) as Record<string, unknown>;
}

describe('MCP client capability log', () => {
    beforeEach(() => {
        mockInfo.mockReset();
    });

    describe('extractMcpClientRecord', () => {
        it('reads a Claude-like payload with elicitation modes', () => {
            // Arrange
            const body = initialize({
                capabilities: {
                    elicitation: { form: {}, url: {} },
                    roots: { listChanged: true },
                    sampling: {}
                }
            });

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record).toEqual({
                clientName: 'claude-ai',
                clientVersion: '0.1.0',
                protocolVersion: null,
                capabilityKeys: ['elicitation', 'roots', 'sampling'],
                elicitation: true,
                elicitationModes: ['form', 'url'],
                sampling: true,
                roots: true
            });
        });

        it('reads a ChatGPT-like payload without elicitation', () => {
            // Arrange
            const body = initialize({
                clientInfo: { name: 'openai-mcp', version: '1.0.0' },
                capabilities: { experimental: { 'openai/visibility': { enabled: true } } }
            });

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record).toMatchObject({
                clientName: 'openai-mcp',
                capabilityKeys: ['experimental'],
                elicitation: false,
                elicitationModes: [],
                sampling: false,
                roots: false
            });
        });

        it('reads a 2026-07-28 server/discover envelope', () => {
            // Arrange
            const body = {
                jsonrpc: '2.0',
                id: 1,
                method: 'server/discover',
                params: {
                    _meta: {
                        [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
                        [CLIENT_INFO_META_KEY]: { name: 'claude-code', version: '3.0.0' },
                        [CLIENT_CAPABILITIES_META_KEY]: { elicitation: {} }
                    }
                }
            };

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record).toMatchObject({
                clientName: 'claude-code',
                protocolVersion: '2026-07-28',
                elicitation: true,
                elicitationModes: []
            });
        });

        it('drops oversized and control-character values', () => {
            // Arrange
            const body = initialize({
                clientInfo: { name: 'x'.repeat(101), version: '1\n[ERROR] forged' },
                capabilities: { ['k'.repeat(41)]: {}, 'bad key': {}, roots: {} }
            });

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record).toMatchObject({
                clientName: null,
                clientVersion: null,
                capabilityKeys: ['roots']
            });
        });

        it.each([
            ['null body', null],
            ['batch', [initialize()]],
            ['other method', { method: 'tools/call', params: { arguments: { text: 'hi' } } }],
            ['no params', { method: 'initialize' }],
            ['capabilities not an object', initialize({ capabilities: 'all' })]
        ])('returns null for %s', (_label, body) => {
            // Act / Assert
            expect(extractMcpClientRecord({ body })).toBeNull();
        });
    });

    describe('withMcpClientLog', () => {
        it('logs only the allowed fields, with the negotiated version', async () => {
            // Arrange
            const request = post(
                JSON.stringify(
                    initialize({
                        clientInfo: { name: 'claude-ai', version: '1', email: 'a@b.c' },
                        capabilities: { elicitation: { form: { secret: 'v' } } }
                    })
                )
            );

            // Act
            await withMcpClientLog({ request, handle: async () => okResult() });
            const entry = await loggedEntry();

            // Assert
            expect(Object.keys(entry).sort()).toEqual(ALLOWED_KEYS);
            expect(entry.protocolVersion).toBe('2025-06-18');
            expect(JSON.stringify(mockInfo.mock.calls)).not.toMatch(/secret|a@b\.c/);
        });

        it('leaves the request and response bodies readable', async () => {
            // Arrange
            const body = JSON.stringify(initialize());
            const request = post(body);
            let seen = '';

            // Act
            const response = await withMcpClientLog({
                request,
                handle: async () => {
                    seen = await request.text();
                    return okResult();
                }
            });

            // Assert
            expect(seen).toBe(body);
            expect(await response.text()).toContain('2025-06-18');
        });

        it.each([
            ['malformed JSON', '{not json', okResult],
            [
                'an error response',
                JSON.stringify(initialize()),
                () => sse({ jsonrpc: '2.0', id: 1, error: { code: -32602 } })
            ],
            [
                'a rejected request',
                JSON.stringify(initialize()),
                () => new Response('{}', { status: 406 })
            ]
        ])('serves %s without logging', async (_label, body, answer) => {
            // Arrange
            const expected = answer();

            // Act
            const response = await withMcpClientLog({
                request: post(body),
                handle: async () => expected
            });
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Assert
            expect(response).toBe(expected);
            expect(mockInfo).not.toHaveBeenCalled();
        });
    });
});
