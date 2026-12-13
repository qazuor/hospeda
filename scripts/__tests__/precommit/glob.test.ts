/**
 * Unit tests for the pre-commit runner's glob matcher (HOS-2808, HOS-2799 T-7.1).
 */
import { describe, expect, it } from 'vitest';
import { globToRegExp, matchesAnyGlob } from '../../precommit/glob.js';

describe('globToRegExp', () => {
    it.each([
        ['{apps,packages}/**/*.{ts,tsx}', 'apps/api/src/a.ts', true],
        ['{apps,packages}/**/*.{ts,tsx}', 'packages/db/src/deep/b.tsx', true],
        ['{apps,packages}/**/*.{ts,tsx}', 'apps/a.ts', true],
        ['{apps,packages}/**/*.{ts,tsx}', 'apps/api/README.md', false],
        ['{apps,packages}/**/*.{ts,tsx}', 'scripts/a.ts', false],
        ['{apps,packages}/**/*.{ts,tsx}', 'apps/api/src/a.ts.bak', false],
        // Dot-directories are crossed (node:path matchesGlob would skip them).
        ['{apps,packages}/**/*.{ts,tsx}', 'apps/admin/.storybook/main.ts', true],
        // Spaces are literal characters.
        ['apps/api/test/**/*.ts', 'apps/api/test/my dir/a b.test.ts', true],
        ['*.md', 'README.md', true],
        ['*.md', 'docs/README.md', false],
        ['vitest.config.ts', 'vitest.config.ts', true],
        ['vitest.config.ts', 'vitestXconfig.ts', false],
        ['a?.ts', 'ab.ts', true],
        ['a?.ts', 'a/.ts', false],
        ['scripts/baselines/x.json', 'scripts/baselines/x.json', true],
        ['{apps,packages}/**/{test,__tests__}/**/*.{ts,tsx}', 'packages/x/test/helpers/h.ts', true],
        ['{apps,packages}/**/{test,__tests__}/**/*.{ts,tsx}', 'apps/web/src/__tests__/a.tsx', true],
        ['{apps,packages}/**/{test,__tests__}/**/*.{ts,tsx}', 'apps/web/src/testing/a.tsx', false]
    ])('%s vs %s -> %s', (glob, path, expected) => {
        // Arrange
        const regex = globToRegExp({ glob });

        // Act
        const matched = regex.test(path);

        // Assert
        expect(matched).toBe(expected);
    });

    it('rejects an unclosed brace', () => {
        expect(() => globToRegExp({ glob: '{a,b' })).toThrow(/unclosed/);
    });
});

describe('matchesAnyGlob', () => {
    it('is true when any glob matches and false for none', () => {
        expect(matchesAnyGlob({ path: 'x/y.ts', globs: ['*.md', 'x/*.ts'] })).toBe(true);
        expect(matchesAnyGlob({ path: 'x/y.ts', globs: ['*.md'] })).toBe(false);
        expect(matchesAnyGlob({ path: 'x/y.ts', globs: [] })).toBe(false);
    });
});
