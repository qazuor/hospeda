/**
 * Unit tests for the admin unused-code detector (HOS-3705, F3.80a).
 *
 * Each test feeds a synthetic `apps/admin`-shaped tree to the walker and
 * asserts the verdict. The repo-wide run happens by hand here (F3.80a) and
 * in CI later (F3.80c); these tests are what stops the traversal rules from
 * silently rotting — most of all the barrel rule, which is the one the
 * audit's 32 re-export-only dead files depend on.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PERMANENT_DEPENDENCIES } from '../admin-unused-code/dependencies.js';
import { evaluateExceptions, readExceptions } from '../admin-unused-code/exceptions.js';
import {
    adminSrcDir,
    collectEntryFiles,
    findUnusedFiles,
    scanAdminDependencies
} from '../check-admin-unused-code.js';

let fixtureRoot: string | null = null;

function makeFixture(): string {
    const root = mkdtempSync(join(tmpdir(), 'unused-code-'));
    fixtureRoot = root;
    return root;
}

function write(root: string, relPath: string, content: string): void {
    const full = join(root, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
}

/** Standard tree used by several cases: one route root plus components. */
function writeStandardTree(root: string): void {
    write(
        root,
        'apps/admin/src/routes/index.tsx',
        [
            "import { Used } from '@/components';",
            "const loadLazy = () => import('@/components/lazy-comp');",
            "import themeUrl from '@/styles/theme.css?url';",
            'export const Route = { used: Used, loadLazy, themeUrl };'
        ].join('\n')
    );
    write(
        root,
        'apps/admin/src/components/index.ts',
        ["export { Used } from './used-thing';", "export { Orphan } from './orphan';"].join('\n')
    );
    write(root, 'apps/admin/src/components/used-thing.ts', 'export const Used = 1;\n');
    write(root, 'apps/admin/src/components/orphan.ts', 'export const Orphan = 1;\n');
    write(root, 'apps/admin/src/components/lazy-comp.tsx', 'export const LazyComp = () => null;\n');
    write(root, 'apps/admin/src/styles/theme.css', '.theme { color: red; }\n');
}

function scan(root: string): ReturnType<typeof findUnusedFiles> {
    const srcDir = join(root, 'apps/admin/src');
    const entryFiles = collectEntryFiles({ repoRoot: root, srcDir });
    return findUnusedFiles({ repoRoot: root, srcDir, entryFiles, minScanned: 1 });
}

describe('admin dependency declarations', () => {
    it('names unused and duplicate dependencies without counting dead code or comments', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(root, 'apps/admin/src/components/orphan.ts', "import 'dead-only';");
        write(root, 'apps/admin/src/styles/theme.css', '/* @import "comment-only"; */');
        write(
            root,
            'apps/admin/package.json',
            JSON.stringify({
                dependencies: { 'dead-only': '*', 'comment-only': '*', duplicate: '*' },
                devDependencies: { duplicate: '*' },
                scripts: { example: 'echo duplicate' }
            })
        );
        expect(scanAdminDependencies({ repoRoot: root, result: scan(root) })).toEqual({
            unused: ['comment-only', 'dead-only', 'duplicate'],
            duplicates: ['duplicate (dependencies, devDependencies)']
        });
    });

    it('counts imports, CSS directives, config, script files, CLI commands, types and justified peers', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(
            root,
            'apps/admin/src/components/used-thing.ts',
            "import '@scope/widget/subpath'; export const Used = 1;"
        );
        write(
            root,
            'apps/admin/src/styles/theme.css',
            '@import "css-theme"; @plugin "css-plugin";'
        );
        write(root, 'apps/admin/vite.config.ts', "import 'vite-helper';");
        write(root, 'apps/admin/scripts/run.mjs', "import 'script-helper';");
        write(
            root,
            'apps/admin/package.json',
            JSON.stringify({
                dependencies: {
                    '@scope/widget': '*',
                    'css-theme': '*',
                    'css-plugin': '*',
                    'solid-js': '*'
                },
                devDependencies: {
                    '@types/scope__widget': '*',
                    'vite-helper': '*',
                    'script-helper': '*',
                    'test-cli': '*'
                },
                scripts: { check: 'pnpm exec test-cli --flag' }
            })
        );
        expect(PERMANENT_DEPENDENCIES['solid-js']).toMatch(/Nitro/);
        expect(scanAdminDependencies({ repoRoot: root, result: scan(root) })).toEqual({
            unused: [],
            duplicates: []
        });
    });
});

afterEach(() => {
    if (fixtureRoot) {
        rmSync(fixtureRoot, { recursive: true, force: true });
        fixtureRoot = null;
    }
});

describe('check-admin-unused-code', () => {
    it('rejects an expired exception and a same-size replacement', () => {
        const original = { path: 'apps/admin/src/old.ts', reason: 'External entry' };
        const replacement = { path: 'apps/admin/src/new.ts', reason: 'External entry' };
        const base = { permanent: [original], dependencies: [] };
        expect(
            evaluateExceptions({ current: base, base, files: [], dependencies: [] }).problems
        ).toEqual([`Expired file exception: ${original.path}`]);
        expect(
            evaluateExceptions({
                current: { ...base, permanent: [replacement] },
                base,
                files: [replacement.path],
                dependencies: []
            }).problems
        ).toEqual([`New file exception: ${replacement.path}`]);
    });

    it('rejects a new dependency exception', () => {
        const base = { permanent: [], dependencies: [] };
        expect(
            evaluateExceptions({
                current: { ...base, dependencies: [{ name: 'unused', reason: 'Reason' }] },
                base,
                files: [],
                dependencies: ['unused']
            }).problems
        ).toEqual(['New dependency exception: unused']);
    });

    it('fails closed on an unreadable baseline and accepts the current tree', () => {
        const repoRoot = join(import.meta.dirname, '../..');
        expect(() =>
            readExceptions({ repoRoot, baselineSha: 'missing-admin-unused-baseline' })
        ).toThrow('Cannot read baseline');
        const srcDir = adminSrcDir(repoRoot);
        const result = findUnusedFiles({
            repoRoot,
            srcDir,
            entryFiles: collectEntryFiles({ repoRoot, srcDir })
        });
        const { unused, duplicates } = scanAdminDependencies({ repoRoot, result });
        expect(
            evaluateExceptions({
                ...readExceptions({ repoRoot }),
                files: result.unused,
                dependencies: unused
            })
        ).toEqual({ files: [], dependencies: [], problems: [] });
        expect(duplicates).toEqual([]);
    });

    it('reports a plain orphan that nothing imports', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(root, 'apps/admin/src/components/plain-orphan.ts', 'export const Nobody = 1;\n');
        const result = scan(root);
        expect(result.unused).toContain('apps/admin/src/components/plain-orphan.ts');
    });

    it('reports an orphan re-exported by a live barrel whose name nobody imports', () => {
        const root = makeFixture();
        writeStandardTree(root);
        const result = scan(root);
        // The barrel is alive (its `Used` name is imported) and `used-thing`
        // is alive through it, but `orphan` stays tree-shaken away.
        expect(result.unused).toContain('apps/admin/src/components/orphan.ts');
        expect(result.unused).not.toContain('apps/admin/src/components/index.ts');
        expect(result.unused).not.toContain('apps/admin/src/components/used-thing.ts');
    });

    it('keeps a module alive across a dynamic import', () => {
        const root = makeFixture();
        writeStandardTree(root);
        const result = scan(root);
        expect(result.unused).not.toContain('apps/admin/src/components/lazy-comp.tsx');
    });

    it('reports a file used only by a test file', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(
            root,
            'apps/admin/test/components/test-only.test.ts',
            "import { TestOnly } from '../src/components/test-only';\n"
        );
        write(root, 'apps/admin/src/components/test-only.ts', 'export const TestOnly = 1;\n');
        const result = scan(root);
        expect(result.unused).toContain('apps/admin/src/components/test-only.ts');
    });

    it('keeps a CSS file alive when a route imports it with ?url, reports an unimported one', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(root, 'apps/admin/src/styles/dead.css', '.dead { color: red; }\n');
        const result = scan(root);
        expect(result.unused).not.toContain('apps/admin/src/styles/theme.css');
        expect(result.unused).toContain('apps/admin/src/styles/dead.css');
    });

    it('keeps a module alive behind export * when one of its names is requested', () => {
        const root = makeFixture();
        write(
            root,
            'apps/admin/src/routes/index.tsx',
            "import { Deep } from '@/components';\nexport const Route = { Deep };\n"
        );
        write(
            root,
            'apps/admin/src/components/index.ts',
            "export * from './deep';\nexport * from './other';\n"
        );
        write(root, 'apps/admin/src/components/deep.ts', 'export const Deep = 1;\n');
        write(root, 'apps/admin/src/components/other.ts', 'export const Other = 1;\n');
        const result = scan(root);
        expect(result.unused).toContain('apps/admin/src/components/other.ts');
        expect(result.unused).not.toContain('apps/admin/src/components/deep.ts');
        expect(result.unused).not.toContain('apps/admin/src/components/index.ts');
    });

    it('does not let a -prefixed route companion act as a root', () => {
        const root = makeFixture();
        write(root, 'apps/admin/src/routes/index.tsx', 'export const Route = {};\n');
        write(
            root,
            'apps/admin/src/routes/-components/Companion.tsx',
            'export const Companion = () => null;\n'
        );
        const result = scan(root);
        expect(result.unused).toContain('apps/admin/src/routes/-components/Companion.tsx');
    });

    it('fails closed when the scan sees fewer files than the floor', () => {
        const root = makeFixture();
        writeStandardTree(root);
        const srcDir = join(root, 'apps/admin/src');
        const entryFiles = collectEntryFiles({ repoRoot: root, srcDir });
        expect(() =>
            findUnusedFiles({ repoRoot: root, srcDir, entryFiles, minScanned: 99_999 })
        ).toThrow(/floor/);
    });

    it('collects route files and framework entries as roots', () => {
        const root = makeFixture();
        writeStandardTree(root);
        write(root, 'apps/admin/src/server.ts', 'export const server = 1;\n');
        const srcDir = join(root, 'apps/admin/src');
        const entries = collectEntryFiles({ repoRoot: root, srcDir }).map((p) =>
            p.slice(root.length + 1)
        );
        expect(entries).toContain('apps/admin/src/routes/index.tsx');
        expect(entries).toContain('apps/admin/src/server.ts');
    });

    describe('every way a live file can use another', () => {
        const barrel = (leaf: string, name: string) => ({
            'routes/index.tsx': `import { ${name} } from '@/lib';\nexport const Route = ${name};\n`,
            'lib/index.ts': "export * from './leaf';\n",
            'lib/leaf.ts': leaf
        });
        const route = (code: string, files: Readonly<Record<string, string>>) => ({
            'routes/index.tsx': `${code}\nexport const Route = {};\n`,
            ...files
        });

        it.each<readonly [string, Readonly<Record<string, string>>]>([
            [
                'import type',
                route("import type { T } from '@/t';", { 't.ts': 'export type T = 1;' })
            ],
            [
                'export type from',
                route("import type { T } from '@/lib';", {
                    'lib/index.ts': "export type { T } from './t';",
                    'lib/t.ts': 'export type T = 1;'
                })
            ],
            [
                "import('...').Name as a type",
                route("type X = import('@/t').T;", { 't.ts': 'export type T = 1;' })
            ],
            ['export * of an enum', barrel('export enum E { A }', 'E')],
            ['export * of an interface', barrel('export interface I { a: 1 }', 'I')],
            [
                'export * of nested destructuring',
                barrel('export const { a: { deep }, ...rest } = make();', 'deep')
            ],
            ['export * of a rest binding', barrel('export const { a, ...rest } = make();', 'rest')],
            [
                'import() with a static template literal',
                route('const load = () => import(`@/page`);', { 'page.ts': 'export const p = 1;' })
            ],
            [
                'CSS @import, quoted, with url() and without a leading dot',
                route("import '@/a.css';", {
                    'a.css': "@import './b.css';\n@import url(c.css);",
                    'b.css': '',
                    'c.css': ''
                })
            ],
            [
                'new URL(..., import.meta.url)',
                route("new Worker(new URL('../worker.ts', import.meta.url));", {
                    'worker.ts': 'self.onmessage = null;'
                })
            ],
            [
                'import.meta.glob',
                route("import.meta.glob(['../g/**/*.{ts,tsx}', '/src/h/?.ts']);", {
                    'g/a.ts': '',
                    'g/deep/er/b.tsx': '',
                    'h/c.ts': ''
                })
            ]
        ])('%s keeps the file', (_name, files) => {
            const root = makeFixture();
            for (const [path, code] of Object.entries(files)) {
                write(root, `apps/admin/src/${path}`, code);
            }
            expect(scan(root).unused).toEqual([]);
        });

        it('still reports what a glob excludes or does not match, and a commented CSS import', () => {
            const root = makeFixture();
            const files = route(
                "import '@/a.css';\nimport.meta.glob(['../g/*.ts', '!../g/no.ts']);",
                {
                    'a.css': "/* @import './dead.css'; */",
                    'dead.css': '',
                    'g/yes.ts': '',
                    'g/no.ts': '',
                    'g/deep/far.ts': ''
                }
            );
            for (const [path, code] of Object.entries(files)) {
                write(root, `apps/admin/src/${path}`, code);
            }
            expect(scan(root).unused).toEqual([
                'apps/admin/src/dead.css',
                'apps/admin/src/g/deep/far.ts',
                'apps/admin/src/g/no.ts'
            ]);
        });
    });

    it('takes a - prefixed file next to a route for a companion, not a route', () => {
        const root = makeFixture();
        write(root, 'apps/admin/src/routes/index.tsx', 'export const Route = {};\n');
        write(root, 'apps/admin/src/routes/-helper.ts', 'export const helper = 1;\n');
        expect(scan(root).unused).toEqual(['apps/admin/src/routes/-helper.ts']);
    });

    it('leaves the helpers of a __tests__ folder out of the scan', () => {
        const root = makeFixture();
        write(root, 'apps/admin/src/routes/index.tsx', 'export const Route = {};\n');
        write(root, 'apps/admin/src/lib/__tests__/mock.ts', 'export const mock = 1;\n');
        expect(scan(root)).toMatchObject({ scanned: 1, unused: [] });
    });
});
