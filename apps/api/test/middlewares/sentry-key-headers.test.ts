/**
 * HOS-2780: credential headers never reach Sentry. The integration client key
 * (`x-hospeda-integration-key`) and every other `*-key` header (the AI social
 * `x-hospeda-ai-key`) are redacted in the request context the middleware sets, and
 * denied by the SDK's header collection.
 */
import { describe, expect, it } from 'vitest';
import { DENIED_HEADER_FRAGMENTS } from '../../src/lib/sentry';
import { sanitizeHeaders } from '../../src/middlewares/sentry';

const KEY_HEADERS = ['x-hospeda-integration-key', 'X-Hospeda-AI-Key', 'x-some-future-key'];

describe('Sentry credential header redaction', () => {
    it.each(KEY_HEADERS)('redacts %s in the request context', (header) => {
        // Act
        const sanitized = sanitizeHeaders({ [header]: 'plain-credential', accept: 'json' });

        // Assert
        expect(sanitized[header]).toBe('[REDACTED]');
        expect(sanitized.accept).toBe('json');
        expect(JSON.stringify(sanitized)).not.toContain('plain-credential');
    });

    it.each(KEY_HEADERS)('denies %s in the SDK header collection', (header) => {
        // Sentry matches deny entries as case-insensitive substrings of the name.
        const name = header.toLowerCase();

        // Assert
        expect(DENIED_HEADER_FRAGMENTS.some((fragment) => name.includes(fragment))).toBe(true);
        expect(DENIED_HEADER_FRAGMENTS).toContain('x-hospeda-integration-key');
    });

    it('does not redact an ordinary header that merely contains "key"', () => {
        // Act
        const sanitized = sanitizeHeaders({ 'x-keyboard-layout': 'es' });

        // Assert
        expect(sanitized['x-keyboard-layout']).toBe('es');
    });
});
