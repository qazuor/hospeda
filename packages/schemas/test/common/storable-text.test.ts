/**
 * HOS-3250: text PostgreSQL cannot store is refused before the write. The bad
 * characters are escapes, so this file stays plain ASCII there.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { isStorableText, storableText } from '../../src/common/storable-text.js';

const text = (value: string) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }]
});

describe('isStorableText', () => {
    it.each([
        ['plain text with accents and line breaks', 'Año\n\tnuevo'],
        ['an emoji, which is a full surrogate pair', 'Hola \u{1F600}'],
        ['a document', text('Hola \u{1F600}')],
        ['values that are not text', { a: null, b: 1, c: true, d: undefined, e: [] }]
    ])('accepts %s', (_case, value) => {
        expect(isStorableText(value)).toBe(true);
    });

    it.each([
        ['a NUL', 'a\u0000b'],
        ['a high surrogate alone', 'a\ud800b'],
        ['a low surrogate alone', 'a\udc00b'],
        ['a surrogate pair in the wrong order', '\udc00\ud800'],
        ['a NUL in a nested text node', text('a\u0000b')],
        ['a lone surrogate in a nested text node', text('a\ud800b')],
        ['a NUL in an attribute of a mark', { marks: [{ attrs: { href: 'a\u0000' } }] }],
        ['a NUL past the first item of a list', ['ok', 'a\u0000', 'ok']],
        [
            'a lone surrogate in the last node',
            { content: [text('ok'), text('ok'), text('a\ud800')] }
        ],
        ['a NUL in a key', { attrs: { 'a\u0000': 1 } }]
    ])('refuses %s', (_case, value) => {
        expect(isStorableText(value)).toBe(false);
    });

    it('walks a document too deep for recursion', () => {
        let deep: unknown = 'a\u0000';
        for (let level = 0; level < 200_000; level += 1) deep = [deep];

        expect(isStorableText(deep)).toBe(false);
    });
});

describe('storableText', () => {
    it('adds the check to a schema and names its message', () => {
        const schema = storableText(z.string()).trim().min(1);

        expect(schema.parse(' ok ')).toBe('ok');
        expect(schema.safeParse('a\u0000').error?.issues).toMatchObject([
            { message: 'zodError.common.text.unstorable' }
        ]);
    });
});
