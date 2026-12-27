/**
 * HOS-3315 (AC-3.9): the transport distinguishes a proven provider rejection
 * (HTTP 4xx except 408, 409 and 425 — the email did not leave) from an ambiguous
 * outcome (those three, a 5xx, a connection cut, an unreadable or truncated
 * success body — the email may have left). A failure before the request, such as
 * a rendering error, is proven too.
 *
 * Uses a real local HTTP server so the four reviewer cases are exercised
 * against the actual `fetch` path, not a stub.
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-email/render', () => ({
    render: vi.fn(async (_node: unknown, options?: { plainText?: boolean }) =>
        options?.plainText ? 'rendered plain text' : '<html><body>rendered</body></html>'
    )
}));

import { render } from '@react-email/render';
import type { EmailClient } from '../src/client.js';
import { sendEmail } from '../src/send.js';

const TEST_ATTRIBUTION = {
    medium: 'transactional',
    templateKey: 'auth.reset-password'
} as const;

const mockReact = { type: 'div', props: { children: 'Test' } } as never;

let server: ReturnType<typeof createServer>;
let baseUrl: string;
let delivered = 0;

beforeEach(async () => {
    delivered = 0;
    server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            delivered += 1;
            const mode = (server as unknown as { __mode?: string }).__mode;
            if (mode === 'reset') {
                req.socket.destroy();
            } else if (mode === 'badjson') {
                res.writeHead(201);
                res.end('<ok>');
            } else if (mode === 'cutbody') {
                res.writeHead(201, { 'content-length': '500' });
                res.write('{"messageId":');
                setTimeout(() => req.socket.destroy(), 50);
            } else if (mode === '504') {
                res.writeHead(504);
                res.end('gateway timeout');
            } else if (mode?.startsWith('status:')) {
                res.writeHead(Number(mode.slice(7)), { 'content-type': 'application/json' });
                res.end(JSON.stringify({ message: 'provider text' }));
            } else if (mode === '400') {
                res.writeHead(400, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ message: 'API key revoked' }));
            } else if (mode === '429') {
                res.writeHead(429, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ message: 'Too many requests' }));
            } else {
                res.writeHead(201, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ messageId: '<ok>' }));
            }
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
    server.closeAllConnections();
    server.close();
    vi.clearAllMocks();
});

const send = () =>
    sendEmail({
        client: { apiKey: 'fake', baseUrl, recipientAllowlist: '' } as EmailClient,
        to: 'a@example.com',
        subject: 'Proposal',
        react: mockReact,
        attribution: TEST_ATTRIBUTION
    });

describe('sendEmail provider rejection vs ambiguity', () => {
    it.each([
        ['a connection cut after the request', 'reset', 'fetch failed'],
        ['an unreadable 201 body', 'badjson', 'Unexpected token'],
        ['a truncated 201 body', 'cutbody', 'terminated'],
        ['a 504', '504', '504 Gateway Timeout'],
        ['a 408', 'status:408', 'provider text'],
        ['a 409', 'status:409', 'provider text'],
        ['a 425', 'status:425', 'provider text']
    ])('reports %s as an uncertain failure', async (_label, mode, _err) => {
        (server as unknown as { __mode?: string }).__mode = mode;

        const result = await send();

        expect(result.success).toBe(false);
        expect(result.failure).toBe('uncertain');
        expect(result.timedOut).toBeUndefined();
        expect(delivered).toBe(1);
    });

    it.each([
        ['a 400', '400', 'API key revoked', 'rejected'],
        ['a 401', 'status:401', 'provider text', 'rejected'],
        ['a 422', 'status:422', 'provider text', 'rejected'],
        ['a 429', '429', 'Too many requests', 'rate_limited']
    ])('reports %s as a proven rejection', async (_label, mode, error, failure) => {
        (server as unknown as { __mode?: string }).__mode = mode;

        const result = await send();

        expect(result.success).toBe(false);
        expect(result.failure).toBe(failure);
        expect(result.error).toBe(error);
        expect(delivered).toBe(1);
    });

    it('reports a rendering error as a proven rejection, with no request made', async () => {
        vi.mocked(render).mockRejectedValueOnce(new Error('render broke'));

        const result = await send();

        expect(result).toEqual({
            success: false,
            error: 'render broke',
            failure: 'rejected',
            errorCode: 'unknown'
        });
        expect(delivered).toBe(0);
    });
});
