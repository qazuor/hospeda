/**
 * HOS-2780 PR 4: the webhook sender binds the public-address rule to the
 * connection (no DNS-rebinding window between a check and the connect).
 *
 * A real HTTP server listens on 127.0.0.1 and counts the requests it receives;
 * the injected lookup decides what the webhook host resolves to.
 */
import type { LookupAddress } from 'node:dns';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    createIntegrationWebhookSender,
    type IntegrationAddressLookup
} from '../../../src/services/integration';

let server: Server;
let port = 0;
let received: { headers: Record<string, unknown>; body: string }[] = [];
let respondWith = 200;

const resolvesTo =
    (addresses: readonly LookupAddress[]): IntegrationAddressLookup =>
    (_hostname, callback) =>
        callback(null, addresses);

beforeAll(async () => {
    server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            received.push({ headers: req.headers, body });
            res.statusCode = respondWith;
            if (respondWith === 302) res.setHeader('Location', 'http://example.com/');
            res.end('echo of personal data');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
    received = [];
    respondWith = 200;
});

const request = (host = 'hook.test') => ({
    url: `http://${host}:${port}/hook?x=1`,
    headers: { 'Content-Type': 'application/json', 'X-Hospeda-Event-Id': 'e1' },
    body: '{"id":"e1"}',
    timeoutMs: 2_000
});

describe('createIntegrationWebhookSender', () => {
    it('fails a host resolving to 10.0.0.1 with ssrf_blocked and never connects', async () => {
        // Arrange
        const send = createIntegrationWebhookSender({
            blockNonPublic: true,
            lookup: resolvesTo([{ address: '10.0.0.1', family: 4 }])
        });

        // Act
        const result = await send(request());

        // Assert
        expect(result).toEqual({ kind: 'error', errorClass: 'ssrf_blocked' });
        expect(received).toHaveLength(0);
    });

    it('fails when any resolved address is non-public, even next to a public one', async () => {
        // Arrange: the private address is the one a socket would reach here.
        const send = createIntegrationWebhookSender({
            blockNonPublic: true,
            lookup: resolvesTo([
                { address: '93.184.216.34', family: 4 },
                { address: '127.0.0.1', family: 4 }
            ])
        });

        // Act
        const result = await send(request());

        // Assert
        expect(result).toEqual({ kind: 'error', errorClass: 'ssrf_blocked' });
        expect(received).toHaveLength(0);
    });

    it('fails a literal private IP host without a lookup', async () => {
        // Arrange
        const send = createIntegrationWebhookSender({ blockNonPublic: true });

        // Act
        const result = await send(request('127.0.0.1'));

        // Assert
        expect(result).toEqual({ kind: 'error', errorClass: 'ssrf_blocked' });
        expect(received).toHaveLength(0);
    });

    it.each([
        ['[::ffff:127.0.0.1]'],
        ['[::127.0.0.1]']
    ])('fails the embedded-loopback literal %s with ssrf_blocked and never connects', async (host) => {
        // Arrange
        const send = createIntegrationWebhookSender({ blockNonPublic: true });

        // Act
        const result = await send(request(host));

        // Assert
        expect(result).toEqual({ kind: 'error', errorClass: 'ssrf_blocked' });
        expect(received).toHaveLength(0);
    });

    it('turns a synchronous request() throw into an error result, never a rejection', async () => {
        // Arrange: an invalid header value makes node:http throw inside request().
        const send = createIntegrationWebhookSender({
            blockNonPublic: false,
            lookup: resolvesTo([{ address: '127.0.0.1', family: 4 }])
        });

        // Act
        const result = await send({
            ...request(),
            headers: { 'X-Hospeda-Event-Id': 'e1\r\nInjected: yes' }
        });

        // Assert
        expect(result.kind).toBe('error');
        expect(received).toHaveLength(0);
    });

    it('connects to the looked-up address when the rule is off, keeping Host, headers and body', async () => {
        // Arrange: the control case for the tests above.
        const send = createIntegrationWebhookSender({
            blockNonPublic: false,
            lookup: resolvesTo([{ address: '127.0.0.1', family: 4 }])
        });

        // Act
        const result = await send(request());

        // Assert
        expect(result).toEqual({ kind: 'response', status: 200 });
        expect(received).toHaveLength(1);
        expect(received[0]?.headers.host).toBe(`hook.test:${port}`);
        expect(received[0]?.headers['x-hospeda-event-id']).toBe('e1');
        expect(received[0]?.body).toBe('{"id":"e1"}');
    });

    it('does not follow a redirect', async () => {
        // Arrange
        respondWith = 302;
        const send = createIntegrationWebhookSender({
            blockNonPublic: false,
            lookup: resolvesTo([{ address: '127.0.0.1', family: 4 }])
        });

        // Act
        const result = await send(request());

        // Assert
        expect(result).toEqual({ kind: 'response', status: 302 });
        expect(received).toHaveLength(1);
    });

    it('classifies a failed lookup as dns', async () => {
        // Arrange
        const send = createIntegrationWebhookSender({
            blockNonPublic: true,
            lookup: (_hostname, callback) =>
                callback(Object.assign(new Error('nope'), { code: 'ENOTFOUND' }), [])
        });

        // Act
        const result = await send(request());

        // Assert
        expect(result).toEqual({ kind: 'error', errorClass: 'dns' });
    });
});
