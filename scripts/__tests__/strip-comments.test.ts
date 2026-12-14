/**
 * @fileoverview Unit tests for the shared HTML comment stripper of the `check:web-*`
 * source contracts, including input that rebuilds a comment after one is removed.
 */
import { describe, expect, it } from 'vitest';
import { stripHtmlComments } from '../web-source-contracts/strip-comments.js';

describe('stripHtmlComments', () => {
    it('removes a plain comment', () => {
        expect(stripHtmlComments('a<!-- x -->b')).toBe('ab');
    });

    it('removes adjacent comments', () => {
        expect(stripHtmlComments('<!-- a --><!-- b -->c')).toBe('c');
    });

    it('removes a comment rebuilt around a removed one', () => {
        const out = stripHtmlComments('<!<!---->--');
        expect(out).not.toContain('<!--');
        expect(out).toBe('');
    });

    it('leaves no opener behind for deeply nested input', () => {
        const out = stripHtmlComments('<!<!<!---->-->-->x');
        expect(out).not.toContain('<!--');
        expect(out).toBe('<!x');
    });

    it('drops an unterminated comment tail', () => {
        expect(stripHtmlComments('a<!-- never closed')).toBe('a');
    });

    it('returns text without comments unchanged', () => {
        expect(stripHtmlComments('<div>--></div>')).toBe('<div>--></div>');
    });
});
