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
import { getRequestContext, runWithRequestContext } from '../../../src/lib/request-context';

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
                capabilities: { ['k'.repeat(33)]: {}, 'bad key': {}, roots: {} }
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

        it.each(['a"b', 'a\\b'])('drops a name or version holding %s', (value) => {
            // Arrange
            const body = initialize({ clientInfo: { name: value, version: value } });

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record).toMatchObject({ clientName: null, clientVersion: null });
        });

        it('caps the number of capability keys and elicitation modes', () => {
            // Arrange
            const many = (count: number) =>
                Object.fromEntries(Array.from({ length: count }, (_, i) => [`key${i}`, {}]));
            const body = initialize({
                capabilities: { elicitation: many(20), ...many(20) }
            });

            // Act
            const record = extractMcpClientRecord({ body });

            // Assert
            expect(record?.capabilityKeys).toHaveLength(10);
            expect(record?.elicitationModes).toHaveLength(4);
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

        it('logs outside the request context, so no user data is merged in', async () => {
            // Arrange
            const contextAtLog: unknown[] = [];
            mockInfo.mockImplementation(() => contextAtLog.push(getRequestContext()));

            // Act
            await runWithRequestContext({
                store: {
                    requestId: 'req-1',
                    correlationId: 'cor-1',
                    method: 'POST',
                    path: '/mcp',
                    userId: 'USER-SECRET-ID',
                    roles: ['HOST']
                },
                fn: async () => {
                    await withMcpClientLog({
                        request: post(JSON.stringify(initialize())),
                        handle: async () => okResult()
                    });
                }
            });
            await loggedEntry();

            // Assert
            expect(contextAtLog).toEqual([undefined]);
        });

        it('keeps a worst-case line under the truncation limit', async () => {
            // Arrange
            const longKeys = (count: number) =>
                Object.fromEntries(
                    Array.from({ length: count }, (_, i) => [`${i}`.padStart(32, 'k'), {}])
                );
            const request = post(
                JSON.stringify(
                    initialize({
                        clientInfo: { name: 'n'.repeat(100), version: 'v'.repeat(100) },
                        capabilities: {
                            elicitation: longKeys(4),
                            sampling: {},
                            roots: {},
                            ...longKeys(10)
                        }
                    })
                )
            );
            const answer = sse({ id: 1, result: { protocolVersion: 'p'.repeat(32) } });

            // Act
            await withMcpClientLog({ request, handle: async () => answer });
            const entry = await loggedEntry();

            // Assert
            expect((mockInfo.mock.calls[0]?.[0] as string).length).toBeLessThan(1000);
            expect(entry.elicitation).toBe(true);
            expect(Object.keys(entry).indexOf('elicitation')).toBeLessThan(
                Object.keys(entry).indexOf('capabilityKeys')
            );
        });

        it.each([
            ['an oversized body', { 'content-length': String(64 * 1024 + 1) }],
            ['another method named in the header', { 'mcp-method': 'tools/call' }]
        ])('does not read %s', async (_label, headers) => {
            // Arrange
            const request = new Request('https://api.test/mcp', {
                method: 'POST',
                headers,
                body: JSON.stringify(initialize())
            });
            const clone = vi.spyOn(request, 'clone');

            // Act
            await withMcpClientLog({ request, handle: async () => okResult() });

            // Assert
            expect(clone).not.toHaveBeenCalled();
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
                'a non-OK response that carries a result',
                JSON.stringify(initialize()),
                () => new Response(JSON.stringify({ id: 1, result: {} }), { status: 406 })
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
