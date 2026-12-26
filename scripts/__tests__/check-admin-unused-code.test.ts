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
import { collectEntryFiles, findUnusedFiles } from '../check-admin-unused-code.js';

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

function scan(root: string): { readonly scanned: number; readonly unused: readonly string[] } {
    const srcDir = join(root, 'apps/admin/src');
    const entryFiles = collectEntryFiles({ repoRoot: root, srcDir });
    return findUnusedFiles({ repoRoot: root, srcDir, entryFiles, minScanned: 1 });
}

afterEach(() => {
    if (fixtureRoot) {
        rmSync(fixtureRoot, { recursive: true, force: true });
        fixtureRoot = null;
    }
});

describe('check-admin-unused-code', () => {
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
});
