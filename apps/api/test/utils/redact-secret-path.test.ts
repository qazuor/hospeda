/**
 * @file redact-secret-path.test.ts
 * @description HOS-2754: the Brevo webhook secret travels in the URL path, so every
 * sink that writes the path runs it through `redactSecretPaths`. The match is anchored
 * on the route template, so unrelated paths (ids, slugs, other tokens) stay intact.
 */
import { describe, expect, it } from 'vitest';
import {
    REDACTED_SEGMENT,
    redactSecretPaths,
    SECRET_PATH_ROUTE_TEMPLATES
} from '../../src/utils/redact-secret-path';

const SECRET = 'fe43a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c8011';
const BREVO = '/api/v1/public/webhooks/brevo';

describe('redactSecretPaths (HOS-2754)', () => {
    it('registers the Brevo webhook route', () => {
        expect(SECRET_PATH_ROUTE_TEMPLATES).toContain('/api/v1/public/webhooks/brevo/:token');
    });

    it('redacts the secret in a bare path', () => {
        // Act
        const result = redactSecretPaths({ value: `${BREVO}/${SECRET}` });

        // Assert
        expect(result).toBe(`${BREVO}/${REDACTED_SEGMENT}`);
    });

    it('redacts the secret in a full URL and keeps the query string', () => {
        const result = redactSecretPaths({
            value: `https://staging-api.hospeda.com.ar${BREVO}/${SECRET}?retry=1#x`
        });

        expect(result).toBe(`https://staging-api.hospeda.com.ar${BREVO}/[redacted]?retry=1#x`);
    });

    it('redacts the secret inside a log line, keeping what follows it', () => {
        const result = redactSecretPaths({
            value: `✅ HTTP SUCCESS => POST http://localhost${BREVO}/${SECRET} 200 7ms`
        });

        expect(result).toBe(`✅ HTTP SUCCESS => POST http://localhost${BREVO}/[redacted] 200 7ms`);
        expect(result).not.toContain(SECRET);
    });

    it('redacts only the token segment when more segments follow it', () => {
        const result = redactSecretPaths({ value: `${BREVO}/${SECRET}/extra` });

        expect(result).toBe(`${BREVO}/[redacted]/extra`);
    });

    it('redacts every occurrence in the same text', () => {
        const result = redactSecretPaths({ value: `${BREVO}/${SECRET} and ${BREVO}/other` });

        expect(result).toBe(`${BREVO}/[redacted] and ${BREVO}/[redacted]`);
    });

    it.each([
        [
            'a percent-encoded prefix (Hono routes on the decoded path)',
            `/api/v1/public/webhooks/%62revo/${SECRET}`
        ],
        ['an upper-case route', `/API/V1/PUBLIC/WEBHOOKS/BREVO/${SECRET}`],
        ['repeated slashes', `/api/v1/public/webhooks//brevo//${SECRET}`],
        [
            'a full URL with an encoded prefix',
            `https://x.test/api/v1/public/webhooks/%62revo/${SECRET}?a=1`
        ]
    ])('redacts the secret behind %s', (_label, value) => {
        const result = redactSecretPaths({ value });

        expect(result).not.toContain(SECRET);
        expect(result).toContain(REDACTED_SEGMENT);
    });

    it('never returns a decoded control character, so it cannot forge a log line', () => {
        // Arrange: an encoded prefix forces the decoded path, with CR/LF smuggled in.
        const value = `/api/v1/public/webhooks/%62revo/${SECRET} 200%0D%0A[ERROR] forged%E2%80%A8x`;

        // Act
        const result = redactSecretPaths({ value });

        // Assert
        expect(result).not.toContain(SECRET);
        expect(result).not.toMatch(/[\r\n\u2028]/);
        expect(result).toBe(`${BREVO}/[redacted] 200%0D%0A[ERROR] forged%E2%80%A8x`);
    });

    it('redacts a secret whose own characters are percent-encoded', () => {
        const result = redactSecretPaths({ value: `${BREVO}/ab%63d${SECRET}` });

        expect(result).toBe(`${BREVO}/[redacted]`);
    });

    it.each([
        ['the webhooks prefix without a token', `${BREVO}`],
        ['the webhooks prefix with a trailing slash', `${BREVO}/`],
        ['the Mercado Pago webhook', '/api/v1/webhooks/mercadopago/abc123'],
        ['a guest conversation token route', '/api/v1/public/conversations/guest/abc123'],
        [
            'a public resource id',
            '/api/v1/public/accommodations/0f8fad5b-d9cb-469f-a165-70867728950e'
        ],
        ['a lookalike route segment', '/api/v1/public/webhooks/brevox/abc123'],
        ['a different prefix', '/api/v2/public/webhooks/brevo-other/abc123'],
        ['an unrelated encoded path', '/api/v1/public/posts/caf%C3%A9']
    ])('leaves %s untouched', (_label, value) => {
        expect(redactSecretPaths({ value })).toBe(value);
    });
});

describe('redactSecretPaths secret query params (HOS-3019)', () => {
    const WA = '/api/v1/webhooks/whatsapp';
    const VERIFY_TOKEN = 'wa-verify-token-1234567890abcdef';

    it('redacts hub.verify_token in a full URL and keeps the other params', () => {
        const result = redactSecretPaths({
            value: `https://api.hospeda.com.ar${WA}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1158201444`
        });

        expect(result).not.toContain(VERIFY_TOKEN);
        expect(result).toBe(
            `https://api.hospeda.com.ar${WA}?hub.mode=subscribe&hub.verify_token=[redacted]&hub.challenge=1158201444`
        );
    });

    it('redacts it when it is the first or the last param, and inside a log line', () => {
        const first = redactSecretPaths({ value: `${WA}?hub.verify_token=${VERIFY_TOKEN}&a=1` });
        const last = redactSecretPaths({
            value: `GET http://localhost${WA}?a=1&hub.verify_token=${VERIFY_TOKEN} 200 3ms`
        });

        expect(first).toBe(`${WA}?hub.verify_token=[redacted]&a=1`);
        expect(last).toBe(`GET http://localhost${WA}?a=1&hub.verify_token=[redacted] 200 3ms`);
    });

    it('redacts a percent-encoded key and is case-insensitive', () => {
        const encoded = redactSecretPaths({ value: `${WA}?hub%2Everify_token=${VERIFY_TOKEN}` });
        const upper = redactSecretPaths({ value: `${WA}?HUB.VERIFY_TOKEN=${VERIFY_TOKEN}` });

        expect(encoded).not.toContain(VERIFY_TOKEN);
        expect(upper).not.toContain(VERIFY_TOKEN);
    });

    it('redacts the underscore copy Meta sends alongside the dotted one', () => {
        // Shape of Meta's real handshake, observed in production on 2026-12-15:
        // every hub.* param also arrives as hub_*, so the token is in the URL twice.
        const result = redactSecretPaths({
            value: `GET http://api.hospeda.com.ar${WA}?v=2&hub.mode=subscribe&hub.challenge=42&hub.verify_token=${VERIFY_TOKEN}&hub_mode=subscribe&hub_challenge=42&hub_verify_token=${VERIFY_TOKEN} 200 5ms`
        });

        expect(result).not.toContain(VERIFY_TOKEN);
        expect(result).toBe(
            `GET http://api.hospeda.com.ar${WA}?v=2&hub.mode=subscribe&hub.challenge=42&hub.verify_token=[redacted]&hub_mode=subscribe&hub_challenge=42&hub_verify_token=[redacted] 200 5ms`
        );
    });

    it('leaves a URL without the param untouched', () => {
        const value = `${WA}?hub.mode=subscribe&hub.challenge=42`;

        expect(redactSecretPaths({ value })).toBe(value);
    });
});
