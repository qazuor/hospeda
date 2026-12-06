/**
 * HOS-2780 PR 4 (AC-13, spec 7.6): webhook URL rules and the send-error classes.
 * https outside development, no credentials, and in production no host that
 * resolves to a non-public address. DNS is always injected.
 */
import { describe, expect, it } from 'vitest';
import {
    classifyIntegrationSendError,
    isNonPublicAddress,
    validateIntegrationWebhookUrl
} from '../../../src/services/integration';

const resolvesTo = (addresses: readonly string[]) => async () => addresses;

describe('validateIntegrationWebhookUrl', () => {
    it.each(['production', 'test'])('refuses http:// in %s', async (nodeEnv) => {
        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'http://crm.example.com/hook',
            nodeEnv,
            resolveHost: resolvesTo(['93.184.216.34'])
        });

        // Assert
        expect(check).toEqual({ ok: false, reason: 'NOT_HTTPS' });
    });

    it('accepts http:// in development only', async () => {
        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'http://localhost:4000/hook',
            nodeEnv: 'development'
        });

        // Assert
        expect(check).toEqual({ ok: true });
    });

    it('refuses an unparseable URL and other schemes', async () => {
        // Act
        const bad = await validateIntegrationWebhookUrl({ url: 'not a url', nodeEnv: 'test' });
        const ftp = await validateIntegrationWebhookUrl({
            url: 'ftp://crm.example.com',
            nodeEnv: 'development'
        });

        // Assert
        expect(bad).toEqual({ ok: false, reason: 'INVALID_URL' });
        expect(ftp).toEqual({ ok: false, reason: 'NOT_HTTPS' });
    });

    it('refuses credentials inside the URL', async () => {
        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'https://user:pass@crm.example.com/hook',
            nodeEnv: 'test'
        });

        // Assert
        expect(check).toEqual({ ok: false, reason: 'CREDENTIALS_IN_URL' });
    });

    it('does not resolve DNS outside production', async () => {
        // Arrange
        let called = false;

        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'https://internal.local/hook',
            nodeEnv: 'test',
            resolveHost: async () => {
                called = true;
                return ['10.0.0.1'];
            }
        });

        // Assert
        expect(check).toEqual({ ok: true });
        expect(called).toBe(false);
    });

    it.each([
        ['10.1.2.3'],
        ['127.0.0.1'],
        ['169.254.169.254'],
        ['172.20.0.5'],
        ['192.168.1.10'],
        ['100.64.0.1'],
        ['::1'],
        ['fd00::1'],
        ['fe80::1'],
        ['::ffff:10.0.0.1']
    ])('refuses a host resolving to %s in production', async (address) => {
        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'https://crm.example.com/hook',
            nodeEnv: 'production',
            resolveHost: resolvesTo(['93.184.216.34', address])
        });

        // Assert
        expect(check).toEqual({ ok: false, reason: 'PRIVATE_ADDRESS' });
    });

    it('refuses a literal private IP host in production', async () => {
        // Act
        const v4 = await validateIntegrationWebhookUrl({
            url: 'https://10.0.0.8/hook',
            nodeEnv: 'production'
        });
        const v6 = await validateIntegrationWebhookUrl({
            url: 'https://[::1]/hook',
            nodeEnv: 'production'
        });

        // Assert
        expect(v4).toEqual({ ok: false, reason: 'PRIVATE_ADDRESS' });
        expect(v6).toEqual({ ok: false, reason: 'PRIVATE_ADDRESS' });
    });

    it.each([
        ['https://[::127.0.0.1]/hook'],
        ['https://[::ffff:127.0.0.1]/hook'],
        ['https://[::ffff:7f00:1]/hook'],
        ['https://[2002:7f00:1::1]/hook'],
        ['https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/hook']
    ])('refuses the embedded-IPv4 literal %s in production', async (url) => {
        // Act
        const check = await validateIntegrationWebhookUrl({ url, nodeEnv: 'production' });

        // Assert
        expect(check).toEqual({ ok: false, reason: 'PRIVATE_ADDRESS' });
    });

    it('refuses an unresolvable host in production', async () => {
        // Act
        const thrown = await validateIntegrationWebhookUrl({
            url: 'https://nope.example.com/hook',
            nodeEnv: 'production',
            resolveHost: async () => {
                throw new Error('ENOTFOUND');
            }
        });
        const empty = await validateIntegrationWebhookUrl({
            url: 'https://nope.example.com/hook',
            nodeEnv: 'production',
            resolveHost: resolvesTo([])
        });

        // Assert
        expect(thrown).toEqual({ ok: false, reason: 'UNRESOLVABLE' });
        expect(empty).toEqual({ ok: false, reason: 'UNRESOLVABLE' });
    });

    it('accepts a public host in production', async () => {
        // Act
        const check = await validateIntegrationWebhookUrl({
            url: 'https://crm.example.com/hook',
            nodeEnv: 'production',
            resolveHost: resolvesTo(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])
        });

        // Assert
        expect(check).toEqual({ ok: true });
    });
});

describe('isNonPublicAddress', () => {
    it('treats a non-IP as non-public', () => {
        expect(isNonPublicAddress({ address: 'example.com' })).toBe(true);
    });

    it('treats a public address as public', () => {
        expect(isNonPublicAddress({ address: '8.8.8.8' })).toBe(false);
        expect(isNonPublicAddress({ address: '2606:4700:4700::1111' })).toBe(false);
    });
});

describe('classifyIntegrationSendError', () => {
    it.each([
        [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'timeout'],
        [Object.assign(new Error('x'), { name: 'AbortError' }), 'timeout'],
        [new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }), 'dns'],
        [new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }), 'connection_refused'],
        [new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } }), 'tls'],
        [new TypeError('fetch failed', { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }), 'timeout'],
        [new TypeError('fetch failed'), 'network'],
        ['weird', 'network']
    ])('classifies %o as %s', (error, expected) => {
        expect(classifyIntegrationSendError({ error })).toBe(expected);
    });
});
