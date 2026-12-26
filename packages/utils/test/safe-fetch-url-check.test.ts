/**
 * `checkExternalUrl`: the SSRF checks without a request (HOS-4430).
 *
 * DNS is mocked, and so is `undici`, only to prove that nothing is requested.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookup, request } = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));

vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('undici', () => ({ Agent: vi.fn(), request }));

import { checkExternalUrl, safeExternalFetch } from '../src/safe-fetch';

/** Makes the name resolve to these addresses. A literal IP resolves to itself. */
const resolveTo = (...addresses: readonly string[]) =>
    lookup.mockResolvedValue(
        addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    );

describe('checkExternalUrl', () => {
    beforeEach(() => {
        lookup.mockReset();
        request.mockReset();
    });

    it('accepts a public https address without requesting it', async () => {
        resolveTo('93.184.216.34', '2606:2800:220:1::1');

        expect(await checkExternalUrl({ url: 'https://api.example.com/v1' })).toEqual({ ok: true });
        expect(lookup).toHaveBeenCalledWith('api.example.com', { all: true });
        expect(request).not.toHaveBeenCalled();
    });

    it('accepts a public IPv6 literal without DNS', async () => {
        expect(await checkExternalUrl({ url: 'https://[2606:2800:220:1::1]/' })).toEqual({
            ok: true
        });
        expect(lookup).not.toHaveBeenCalled();
    });

    it.each([
        ['not a url', 'INVALID_URL'],
        ['', 'INVALID_URL'],
        ['http://api.example.com', 'NOT_HTTPS'],
        ['file:///etc/passwd', 'NOT_HTTPS'],
        ['https://user:pass@api.example.com', 'EMBEDDED_CREDENTIALS'],
        ['https://user@api.example.com', 'EMBEDDED_CREDENTIALS'],
        ['https://localhost:11434', 'PRIVATE_ADDRESS'],
        ['https://[::1]/', 'PRIVATE_ADDRESS'],
        ['https://[fd00::1]/', 'PRIVATE_ADDRESS'],
        ['https://[::ffff:10.0.0.1]/', 'PRIVATE_ADDRESS'],
        ['https://[::]/', 'PRIVATE_ADDRESS'],
        ['https://[::127.0.0.1]/', 'PRIVATE_ADDRESS'],
        ['https://[64:ff9b::a9fe:a9fe]/', 'PRIVATE_ADDRESS'],
        ['https://[2001::1]/', 'PRIVATE_ADDRESS'],
        ['https://[2002:7f00:1::]/', 'PRIVATE_ADDRESS'],
        ['https://[2001:db8::1]/', 'PRIVATE_ADDRESS']
    ])('refuses %j before any DNS lookup: %s', async (url, reason) => {
        resolveTo('93.184.216.34');

        expect(await checkExternalUrl({ url })).toEqual({ ok: false, reason });
        expect(lookup).not.toHaveBeenCalled();
    });

    it.each([
        ['an internal IPv4 literal', 'https://10.0.0.5', ['10.0.0.5']],
        ['the cloud metadata address', 'https://169.254.169.254', ['169.254.169.254']],
        ['a name that resolves to an internal IPv4', 'https://a.example.com', ['192.168.1.4']],
        ['a name that resolves to an internal IPv6', 'https://a.example.com', ['fe80::1']],
        ...[
            '::',
            '::127.0.0.1',
            '::7f00:1',
            '::ffff:127.0.0.1',
            '64:ff9b::a9fe:a9fe',
            '2001::1',
            '2002:7f00:1::',
            '2001:db8::1',
            'ff02::1',
            '0.0.0.0',
            '100.64.0.1',
            '192.0.0.1',
            '198.18.0.1',
            '224.0.0.1',
            '255.255.255.255'
        ].map((address): [string, string, string[]] => [
            `a name that resolves to ${address}`,
            'https://a.example.com',
            [address]
        ]),
        [
            'a name that mixes public and internal addresses',
            'https://a.example.com',
            ['93.184.216.34', '127.0.0.1']
        ]
    ])('refuses %s', async (_label, url, addresses) => {
        resolveTo(...addresses);

        expect(await checkExternalUrl({ url })).toEqual({ ok: false, reason: 'PRIVATE_ADDRESS' });
        expect(request).not.toHaveBeenCalled();
    });

    it('refuses a name that does not resolve', async () => {
        lookup.mockRejectedValue(new Error('ENOTFOUND'));
        expect(await checkExternalUrl({ url: 'https://nope.example.com' })).toEqual({
            ok: false,
            reason: 'DNS_FAILED'
        });

        resolveTo();
        expect(await checkExternalUrl({ url: 'https://empty.example.com' })).toEqual({
            ok: false,
            reason: 'DNS_FAILED'
        });
    });

    it('leaves the blocked result of safeExternalFetch as it was', async () => {
        const result = await safeExternalFetch({ url: 'http://api.example.com' });

        expect(result).toStrictEqual({
            ok: false,
            status: 0,
            blocked: true,
            error: 'Blocked scheme "http:" — only HTTPS is allowed'
        });
    });
});
