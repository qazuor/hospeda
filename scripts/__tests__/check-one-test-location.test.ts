/**
 * Unit and fixture tests for the one-test-location ratchet (HOS-2864, HOS-2799 T-6.6).
 *
 * They pin how a test file's subject is read, the verdicts against the allowlist
 * (unlisted, stale, ceiling breach), the fail-closed listing (missing root, emptied
 * root) and the real tree's state.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    ALLOWLIST_CEILING,
    ALLOWLIST_PATH,
    type Allowlist,
    APPS,
    compareToAllowlist,
    findViolations,
    listTestFiles,
    readAllowlist,
    run,
    subjectsOf,
    TEST_ROOTS
} from '../check-one-test-location.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

const tempDirs: string[] = [];

afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Builds a fake repo: the four scanned roots (each with a placeholder test unless
 * `skipRoot`/`emptyRoot` says otherwise), the given files and the allowlist.
 */
function makeRepo({
    files,
    allowlist = { entries: [] },
    skipRoot,
    emptyRoot
}: {
    readonly files: Readonly<Record<string, string>>;
    readonly allowlist?: Allowlist | null;
    readonly skipRoot?: string;
    readonly emptyRoot?: string;
}): string {
    const root = mkdtempSync(join(tmpdir(), 'one-test-location-'));
    tempDirs.push(root);
    for (const app of APPS) {
        for (const testRoot of TEST_ROOTS) {
            const rel = `${app}/${testRoot}`;
            if (rel === skipRoot) continue;
            mkdirSync(join(root, rel), { recursive: true });
            if (rel !== emptyRoot) {
                writeFileSync(join(root, rel, 'placeholder.test.ts'), "it('x', () => {});\n");
            }
        }
    }
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
    }
    if (allowlist) {
        mkdirSync(dirname(join(root, ALLOWLIST_PATH)), { recursive: true });
        writeFileSync(join(root, ALLOWLIST_PATH), JSON.stringify(allowlist));
    }
    return root;
}

/** Two test files of `src/components/Foo` in two directories. */
const TWO_LOCATIONS = {
    'apps/admin/test/components/Foo.test.tsx': "import { Foo } from '@/components/Foo';\n",
    'apps/admin/src/components/__tests__/Foo.test.tsx': "import { Foo } from '../Foo';\n"
} as const;

const TWO_LOCATIONS_ENTRY = {
    subject: 'apps/admin/src/components/Foo',
    files: [
        'apps/admin/src/components/__tests__/Foo.test.tsx',
        'apps/admin/test/components/Foo.test.tsx'
    ],
    reason: 'fixture'
} as const;

const silence = () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
};

describe('subjectsOf', () => {
    const file = 'apps/web/test/components/host/Gate.test.tsx';

    it.each([
        [
            'an @/ import of a .client module',
            "import { Gate } from '@/components/host/Gate.client';"
        ],
        ['a relative import', "import { Gate } from '../../../src/components/host/Gate';"],
        ['a dynamic import', "const m = await import('@/components/host/Gate');"],
        [
            'a source read of the .astro file',
            "readFileSync(resolve(__dirname, '../../../src/components/host/Gate.astro'), 'utf8');"
        ],
        ['an app-root src/ path', "readFileSync('src/components/host/Gate.astro', 'utf8');"],
        ['an index module', "import { Gate } from '@/components/host/Gate/index';"]
    ])('reads %s as the subject', (_label, source) => {
        expect(subjectsOf({ file, source })).toEqual(['apps/web/src/components/host/Gate']);
    });

    it.each([
        ['a mocked module', "vi.mock('@/components/host/Gate', () => ({}));"],
        ['a doMock', "vi.doMock('@/components/host/Gate');"],
        ['a typeof import', "type M = typeof import('@/components/host/Gate');"],
        ['a commented import', "// import { Gate } from '@/components/host/Gate';"],
        ['a module with another stem', "import { Other } from '@/components/host/Other';"],
        ['a bare package', "import { Gate } from '@repo/gate';"]
    ])('ignores %s', (_label, source) => {
        expect(subjectsOf({ file, source })).toEqual([]);
    });

    it('ignores every path in a *.guard.test.ts file', () => {
        expect(
            subjectsOf({
                file: 'apps/web/test/pages/Gate.guard.test.ts',
                source: "readFileSync('src/components/host/Gate.astro');"
            })
        ).toEqual([]);
    });
});

describe('findViolations', () => {
    it('reports one subject tested from two directories', () => {
        const sources = new Map(Object.entries(TWO_LOCATIONS));
        expect(findViolations({ sources })).toEqual([
            { subject: TWO_LOCATIONS_ENTRY.subject, files: TWO_LOCATIONS_ENTRY.files }
        ]);
    });

    it('accepts several files of one subject in one directory', () => {
        const sources = new Map([
            ['apps/web/test/c/Foo.test.tsx', "import '@/c/Foo';"],
            ['apps/web/test/c/Foo.render.test.tsx', "import '@/c/Foo';"]
        ]);
        expect(findViolations({ sources })).toEqual([]);
    });

    it('does not pair two modules that only share a basename', () => {
        const sources = new Map([
            ['apps/admin/test/features/events/score.test.ts', "import '@/features/events/score';"],
            ['apps/admin/test/features/posts/score.test.ts', "import '@/features/posts/score';"]
        ]);
        expect(findViolations({ sources })).toEqual([]);
    });
});

describe('compareToAllowlist', () => {
    const violation = { subject: TWO_LOCATIONS_ENTRY.subject, files: TWO_LOCATIONS_ENTRY.files };

    it('passes a violation listed with its exact files', () => {
        const result = compareToAllowlist({
            violations: [violation],
            allowlist: { entries: [TWO_LOCATIONS_ENTRY] },
            ceiling: 1
        });
        expect(result).toEqual({ unlisted: [], stale: [], ceilingBreach: null });
    });

    it('flags a listed subject that gained a third file', () => {
        const grown = {
            ...violation,
            files: [...violation.files, 'apps/admin/test/x/Foo.test.tsx']
        };
        const result = compareToAllowlist({
            violations: [grown],
            allowlist: { entries: [TWO_LOCATIONS_ENTRY] },
            ceiling: 1
        });
        expect(result.unlisted).toEqual([grown]);
        expect(result.stale).toEqual([TWO_LOCATIONS_ENTRY]);
    });
});

describe('run (fixtures)', () => {
    it('fails a tree with a subject tested in two locations (failing fixture)', () => {
        silence();
        const root = makeRepo({ files: TWO_LOCATIONS });
        expect(run({ rootDir: root, minFiles: 1 })).toBe(1);
    });

    it('passes a tree with one location per subject (passing fixture)', () => {
        silence();
        const root = makeRepo({
            files: { 'apps/admin/test/components/Foo.test.tsx': "import '@/components/Foo';\n" }
        });
        expect(run({ rootDir: root, minFiles: 1 })).toBe(0);
    });

    it('passes an allowlisted pair within the ceiling', () => {
        silence();
        const root = makeRepo({
            files: TWO_LOCATIONS,
            allowlist: { entries: [TWO_LOCATIONS_ENTRY] }
        });
        expect(run({ rootDir: root, minFiles: 1, ceiling: 1 })).toBe(0);
    });

    it('fails when an entry is ADDED past the ceiling (the list only shrinks)', () => {
        silence();
        const root = makeRepo({
            files: TWO_LOCATIONS,
            allowlist: { entries: [TWO_LOCATIONS_ENTRY] }
        });
        expect(run({ rootDir: root, minFiles: 1, ceiling: 0 })).toBe(1);
    });

    it('fails a stale entry whose pair was merged', () => {
        silence();
        const root = makeRepo({
            files: { 'apps/admin/test/components/Foo.test.tsx': "import '@/components/Foo';\n" },
            allowlist: { entries: [TWO_LOCATIONS_ENTRY] }
        });
        expect(run({ rootDir: root, minFiles: 1, ceiling: 1 })).toBe(1);
    });

    it('fails closed when a scanned root is missing (missing-dir fixture)', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const root = makeRepo({ files: {}, skipRoot: 'apps/web/src' });
        expect(run({ rootDir: root, minFiles: 1 })).toBe(1);
        expect(error.mock.calls.flat().join('\n')).toContain('apps/web/src does not exist');
        expect(() => listTestFiles({ rootDir: root, minFiles: 1 })).toThrow(/does not exist/);
    });

    it('fails closed when the roots hold fewer files than the floor (emptied-dir fixture)', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const root = makeRepo({ files: {}, emptyRoot: 'apps/admin/test' });
        expect(run({ rootDir: root, minFiles: 4 })).toBe(1);
        expect(error.mock.calls.flat().join('\n')).toContain('expected at least 4');
    });

    it('fails closed when the allowlist file is missing', () => {
        silence();
        const root = makeRepo({ files: {}, allowlist: null });
        expect(run({ rootDir: root, minFiles: 1 })).toBe(1);
    });
});

describe('the real tree', () => {
    it('freezes the allowlist ceiling at 0 (raising it needs this test changed too)', () => {
        expect(ALLOWLIST_CEILING).toBe(0);
    });

    it('holds exactly ALLOWLIST_CEILING entries (lower the ceiling with the list)', () => {
        expect(readAllowlist({ rootDir: REPO_ROOT }).entries).toHaveLength(ALLOWLIST_CEILING);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:one-test-location' }))(
        'passes on the repository',
        () => {
            silence();
            expect(run({ rootDir: REPO_ROOT })).toBe(0);
        }
    );
});
