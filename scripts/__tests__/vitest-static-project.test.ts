/**
 * Tests for `resolveStaticTestFiles` (vitest.shared.config.ts, HOS-2799 T-7.6): the one
 * resolved list both the `static` project includes and the main project excludes.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveStaticTestFiles } from '../../vitest.shared.config';

let root: string;

/** Creates empty files under the fixture root. */
function touch({ files }: { readonly files: readonly string[] }): void {
    for (const file of files) {
        const path = join(root, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, '');
    }
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'static-project-'));
    touch({
        files: [
            'test/static-guards/a.test.ts',
            'test/static-guards/helper.ts',
            'test/lib/b.guard.test.ts',
            'test/lib/c.test.ts',
            'test/e2e/d.guard.test.ts',
            'test/lib/e.test.ts'
        ]
    });
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

const PATTERNS = ['test/static-guards/**/*.test.ts', 'test/**/*.guard.test.ts'];

describe('resolveStaticTestFiles', () => {
    it('returns the sorted matches minus ignored and kept files, plus the extras', () => {
        // Arrange / Act
        const files = resolveStaticTestFiles({
            root,
            patterns: PATTERNS,
            ignore: ['test/e2e/**'],
            extraFiles: ['test/lib/c.test.ts'],
            keepInMain: ['test/lib/b.guard.test.ts']
        });

        // Assert
        expect(files).toEqual(['test/lib/c.test.ts', 'test/static-guards/a.test.ts']);
    });

    it('never returns a non-test helper that sits in a static directory', () => {
        const files = resolveStaticTestFiles({ root, patterns: PATTERNS, ignore: ['test/e2e/**'] });
        expect(files).not.toContain('test/static-guards/helper.ts');
        expect(files).toEqual(['test/lib/b.guard.test.ts', 'test/static-guards/a.test.ts']);
    });

    it('throws on a keepInMain entry that no pattern matches (stale entry)', () => {
        expect(() =>
            resolveStaticTestFiles({ root, patterns: PATTERNS, keepInMain: ['test/lib/c.test.ts'] })
        ).toThrow(/keepInMain entry matches no static pattern: test\/lib\/c\.test\.ts/);
    });

    it('throws on an extra file that does not exist', () => {
        expect(() =>
            resolveStaticTestFiles({ root, patterns: PATTERNS, extraFiles: ['test/gone.test.ts'] })
        ).toThrow(/extraFiles entry does not exist: test\/gone\.test\.ts/);
    });

    it('throws on an extra file the patterns already match', () => {
        expect(() =>
            resolveStaticTestFiles({
                root,
                patterns: PATTERNS,
                extraFiles: ['test/lib/b.guard.test.ts']
            })
        ).toThrow(/extraFiles entry is already matched/);
    });

    it('throws on a path vitest would read as a glob', () => {
        touch({ files: ['test/lib/[slug].guard.test.ts'] });
        expect(() => resolveStaticTestFiles({ root, patterns: PATTERNS })).toThrow(
            /glob metacharacters: test\/lib\/\[slug\]\.guard\.test\.ts/
        );
    });
});
