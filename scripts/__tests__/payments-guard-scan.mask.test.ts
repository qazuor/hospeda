/**
 * @fileoverview `maskSource` (HOS-2808): the faster masking must blank exactly
 * what the per-character version blanked, and a cached result must be safe to
 * share between guards.
 */
import { describe, expect, it } from 'vitest';
import { maskSource } from '../payments-guard-scan.js';

describe('maskSource', () => {
    it('blanks comments and string contents but keeps length, newlines and code', () => {
        // Arrange
        const source = 'const a = \'x/y\'; // note\n/* a\nb */ f("q");';

        // Act
        const { code, strings, comments } = maskSource({ source });

        // Assert
        expect(code).toBe('const a = \'   \';        \n    \n     f(" ");');
        expect(code).toHaveLength(source.length);
        expect(strings.map((s) => s.value)).toEqual(['x/y', 'q']);
        expect(comments).toEqual([
            { start: 17, end: 24 },
            { start: 25, end: 34 }
        ]);
    });

    it('blanks template text but keeps the code inside nested substitutions', () => {
        const source = ['const t = `a$', '{f({ k: `b$', '{1}` })}c`;'].join('');

        const { code } = maskSource({ source });

        expect(code).toBe(['const t = ` $', '{f({ k: ` $', '{1}` })} `;'].join(''));
    });

    it('blanks each UTF-16 code unit, lone surrogates and newlines inside strings included', () => {
        const source = "'a\ud800b' `x\ny` 'é😀'";

        const { code } = maskSource({ source });

        expect(code).toBe("'   ' ` \n ` '   '");
        expect(code).toHaveLength(source.length);
    });

    it('serves a repeat from the cache, frozen so no caller can alter it', () => {
        const source = "const z = 'cached'; // once";

        const first = maskSource({ source });
        const second = maskSource({ source: `${source}` });

        expect(second).toBe(first);
        expect(Object.isFrozen(first)).toBe(true);
        expect(() => (first.strings as unknown[]).push('x')).toThrow(TypeError);
    });
});
