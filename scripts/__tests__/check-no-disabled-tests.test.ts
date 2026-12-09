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

    it('still sees code that follows a same-line block comment', () => {
        expect(kinds(`/* temp */ it.${O}('a', () => {});`)).toEqual(['only']);
        expect(kinds(`it('a', () => {}); /* x */ it.${S}('b', () => {});`)).toEqual(['skip']);
    });

    it('ignores a block comment that opens and closes around the call', () => {
        expect(kinds(`/* it.${O}('a') */ it('b', () => {});`)).toEqual([]);
        expect(kinds(`/* open\n it.${S}('a')\n close */ it('b', () => {});`)).toEqual([]);
    });

    it('reports the line number', () => {
        const [v] = findDisabledTests({
            file: 'x.test.ts',
            source: `it('a', () => {});\n\nit.${O}('b', () => {});`
        });
        expect(v?.line).toBe(3);
    });
});

describe('db-skip rule (integration directories)', () => {
    const find = (file: string, source: string) =>
        findDisabledTests({ file, source }).map((v) => v.kind);

    it.each([
        ['it.skipIf', "it.skipIf(!isDbAvailable())('a', () => {});"],
        ['describe.skipIf', "describe.skipIf(!isServiceTestDbAvailable())('a', () => {});"],
        ['spaced', "it.skipIf( ! isDbAvailable ( ) )('a', () => {});"]
    ])('flags %s under an integration directory', (_name, source) => {
        expect(find('packages/db/test/integration/a.test.ts', source)).toEqual(['db-skip']);
    });

    it('leaves skipIf(!isXAvailable()) alone outside integration directories', () => {
        expect(
            find('packages/db/test/unit/a.test.ts', "it.skipIf(!isDbAvailable())('a', () => {});")
        ).toEqual([]);
    });

    it('does not flag other conditional skips in integration directories', () => {
        expect(
            find('packages/x/test/integration/a.test.ts', "it.skipIf(isCI)('a', () => {});")
        ).toEqual([]);
    });

    it('flags a NEW skipIf(!isXAvailable()) in an integration tree (mutation)', () => {
        const root = makeTree({
            'packages/x/test/integration/a.test.ts': "it.skipIf(!isDbAvailable())('a', () => {});"
        });
        const result = scanRepo({ rootDir: root, allowlist: {} });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatchObject({ kind: 'db-skip' });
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

    it('scans the vitest unit tests of apps/e2e (only the Playwright tree is excluded)', () => {
        const root = makeTree({
            'apps/e2e/test/unit/x.test.ts': `it.${O}('x', () => {});`
        });
        const result = scanRepo({ rootDir: root, allowlist: {} });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatchObject({
            file: 'apps/e2e/test/unit/x.test.ts',
            kind: 'only'
        });
    });

    it('leaves apps/e2e/tests Playwright specs to their own guard', () => {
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

describe('allowlist (frozen, shrink-only, by file and by count)', () => {
    const file = 'packages/ui/test/Old.test.tsx';
    const entry = (skips: number) => ({ [file]: { skips, reason: 'HOS-2804' } });
    const twoSkips = `describe.${S}('A', () => {});\ndescribe.${S}('B', () => {});`;

    it('tolerates exactly the recorded number of hard skips', () => {
        const root = makeTree({ [file]: twoSkips });
        const result = scanRepo({ rootDir: root, allowlist: entry(2) });
        expect(result.violations).toEqual([]);
        expect(result.shrinkable).toEqual([]);
    });

    it('fails a NEW skip in an allowlisted file (more than recorded)', () => {
        const root = makeTree({ [file]: `${twoSkips}\ndescribe.${S}('C', () => {});` });
        const result = scanRepo({ rootDir: root, allowlist: entry(2) });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]?.line).toBe(3);
    });

    it('asks to lower the entry when fewer skips remain', () => {
        const root = makeTree({ [file]: `describe.${S}('A', () => {});` });
        expect(scanRepo({ rootDir: root, allowlist: entry(2) }).shrinkable).toEqual([
            { file, allowed: 2, actual: 1 }
        ]);
    });

    it('asks to remove the entry when no skip remains', () => {
        const root = makeTree({ [file]: "it('Old', () => {});" });
        expect(scanRepo({ rootDir: root, allowlist: entry(1) }).shrinkable).toEqual([
            { file, allowed: 1, actual: 0 }
        ]);
    });

    it('never tolerates .only, even in an allowlisted file', () => {
        const root = makeTree({ [file]: `it.${O}('Old', () => {});` });
        expect(scanRepo({ rootDir: root, allowlist: entry(1) }).violations).toHaveLength(1);
    });

    it('holds exactly the 4 known .tsx files with counts 1, 1, 2, 3 and HOS-2804 reasons', () => {
        expect(Object.keys(ALLOWLIST)).toHaveLength(4);
        expect(
            Object.values(ALLOWLIST)
                .map((e) => e.skips)
                .sort()
        ).toEqual([1, 1, 2, 3]);
        for (const [path, { reason }] of Object.entries(ALLOWLIST)) {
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
        expect(result.shrinkable).toEqual([]);
    });
});
