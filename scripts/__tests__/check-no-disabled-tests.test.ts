/**
 * Unit tests for the disabled-test guard (HOS-2801 T-0.7).
 *
 * They pin the predicate, the scope (`.tsx` included, `apps/e2e` excluded), the
 * frozen shrink-only allowlist, and the real-tree state, including a
 * mutation-style case: a NEW a hard skip call in a `.tsx` file must fail.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    ALLOWLIST,
    findDisabledTests,
    MIN_SCANNED_FILES,
    scanRepo
} from '../check-no-disabled-tests.js';

// Built, never written literally: this file is itself scanned by the guard.
const S = 'skip';
const O = 'only';

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeTree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'no-disabled-'));
    dirs.push(root);
    for (const [rel, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), content);
    }
    return root;
}

const kinds = (source: string) =>
    findDisabledTests({ file: 'x.test.ts', source }).map((v) => v.kind);

describe('findDisabledTests', () => {
    it.each([
        ['describe.skip', `describe.${S}('a', () => {});`, 'skip'],
        ['it.skip', `it.${S}('a', () => {});`, 'skip'],
        ['test.skip', `test.${S}('a', () => {});`, 'skip'],
        ['it.only', `it.${O}('a', () => {});`, 'only'],
        ['describe.only', `describe.${O}('a', () => {});`, 'only'],
        ['a runtime ctx call (same as the old grep)', `ctx.${S}();`, 'skip'],
        ['spaced call', `describe.${S} ('a', () => {});`, 'skip']
    ])('flags %s', (_name, source, kind) => {
        expect(kinds(source)).toEqual([kind]);
    });

    it.each([
        ['conditional skip', "it.skipIf(isCI)('a', () => {});"],
        ['line comment', `// it.${S}('a')`],
        ['block comment', `/* describe.${S}('a') */`],
        ['multi-line JSDoc', `/**\n * never describe.${S}('a')\n */\nit('a', () => {});`],
        ['plain test', "it('a', () => {});"]
    ])('ignores %s', (_name, source) => {
        expect(kinds(source)).toEqual([]);
    });

    it('reports the line number', () => {
        const [v] = findDisabledTests({
            file: 'x.test.ts',
            source: `it('a', () => {});\n\nit.${O}('b', () => {});`
        });
        expect(v?.line).toBe(3);
    });
});

describe('scanRepo scope', () => {
    it('flags a NEW describe.skip in a .tsx test (mutation)', () => {
        const root = makeTree({
            'packages/ui/test/Button.test.tsx': `describe.${S}('Button', () => {});`
        });
        const result = scanRepo({ rootDir: root, allowlist: {} });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatchObject({
            file: 'packages/ui/test/Button.test.tsx',
            kind: 'skip'
        });
    });

    it('covers tests outside a test/ directory and .spec files', () => {
        const root = makeTree({
            'apps/web/src/a.spec.ts': `it.${O}('a', () => {});`,
            'scripts/__tests__/b.test.ts': `it.${S}('b', () => {});`
        });
        expect(scanRepo({ rootDir: root, allowlist: {} }).violations).toHaveLength(2);
    });

    it('leaves apps/e2e Playwright specs to their own guard', () => {
        const root = makeTree({
            'apps/e2e/tests/a.spec.ts': `test.${S}('a', () => {});`,
            'packages/x/test/ok.test.ts': "it('ok', () => {});"
        });
        expect(scanRepo({ rootDir: root, allowlist: {} }).violations).toEqual([]);
    });

    it('does not scan non-test files or build output', () => {
        const root = makeTree({
            'packages/x/src/helper.ts': `it.${S}('a')`,
            'packages/x/dist/a.test.ts': `it.${S}('a')`
        });
        expect(scanRepo({ rootDir: root, allowlist: {} })).toMatchObject({
            scannedFiles: 0,
            violations: []
        });
    });
});

describe('allowlist (frozen, shrink-only)', () => {
    const file = 'packages/ui/test/Old.test.tsx';

    it('tolerates a hard skip in an allowlisted file', () => {
        const root = makeTree({ [file]: `describe.${S}('Old', () => {});` });
        const result = scanRepo({ rootDir: root, allowlist: { [file]: 'HOS-2804' } });
        expect(result.violations).toEqual([]);
        expect(result.staleAllowlist).toEqual([]);
    });

    it('never tolerates .only, even in an allowlisted file', () => {
        const root = makeTree({ [file]: `it.${O}('Old', () => {});` });
        expect(
            scanRepo({ rootDir: root, allowlist: { [file]: 'HOS-2804' } }).violations
        ).toHaveLength(1);
    });

    it('reports an entry whose skip is gone, so the list can only shrink', () => {
        const root = makeTree({ [file]: "it('Old', () => {});" });
        expect(
            scanRepo({ rootDir: root, allowlist: { [file]: 'HOS-2804' } }).staleAllowlist
        ).toEqual([file]);
    });

    it('holds exactly the 4 known .tsx files, each with a reason naming HOS-2804', () => {
        expect(Object.keys(ALLOWLIST)).toHaveLength(4);
        for (const [path, reason] of Object.entries(ALLOWLIST)) {
            expect(path).toMatch(/\.test\.tsx$/);
            expect(reason).toContain('HOS-2804');
        }
    });
});

describe('the real repository', () => {
    const result = scanRepo({ rootDir: resolve(import.meta.dirname, '../..') });

    it('scans enough files to be a real scan', () => {
        expect(result.scannedFiles).toBeGreaterThanOrEqual(MIN_SCANNED_FILES);
    });

    it('is clean: no .only, no hard skip outside the allowlist, no stale entry', () => {
        expect(result.violations).toEqual([]);
        expect(result.staleAllowlist).toEqual([]);
    });
});
