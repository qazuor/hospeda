/**
 * @fileoverview Tests for the vitest worker-cap guard: each predicate fails on
 * its mutation, clean shapes pass, the real tree is green, and the guard is
 * wired into `check:guards` and its own CI Guards step.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkConfigSource, run } from '../check-vitest-worker-cap.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HELPER_CONFIG = `export default { test: { maxWorkers: resolveTestWorkers({ ci: 3, local: 3 }).workers } };`;

describe('checkConfigSource', () => {
    it('accepts a config that uses the helper', () => {
        expect(checkConfigSource({ file: 'a.ts', source: HELPER_CONFIG })).toEqual([]);
    });

    it('accepts a serial config with fileParallelism: false', () => {
        const source = 'export default { test: { fileParallelism: false } };';
        expect(checkConfigSource({ file: 'a.ts', source })).toEqual([]);
    });

    it('fails a numeric maxWorkers literal (mutation: maxWorkers: 3)', () => {
        const source = 'export default { test: { maxWorkers: 3 } };';
        const result = checkConfigSource({ file: 'a.ts', source });
        expect(result.map((v) => v.predicate)).toEqual(['a', 'b']);
    });

    it('fails a numeric literal even when the helper is also present', () => {
        const source = `${HELPER_CONFIG}\nexport const other = { test: { maxWorkers: 8 } };`;
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toEqual(['a']);
    });

    it('fails a config with neither the helper nor fileParallelism: false', () => {
        const source = 'export default { test: { include: ["x"] } };';
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it('ignores maxWorkers mentioned in comments', () => {
        const source = `/** was maxWorkers: 3 */\n// maxWorkers: 1\n${HELPER_CONFIG}`;
        expect(checkConfigSource({ file: 'a.ts', source })).toEqual([]);
    });

    it('does not take a mention of the helper in a comment as a use', () => {
        const source = '// resolveTestWorkers( ... )\nexport default { test: {} };';
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it.each([
        ['a string', "maxWorkers: '3'"],
        ['an identifier', 'maxWorkers: workers'],
        ['arithmetic', 'maxWorkers: resolveTestWorkers({ ci: 3, local: 3 }).workers + 1'],
        ['the helper without .workers', 'maxWorkers: resolveTestWorkers({ ci: 3, local: 3 })'],
        ['a different property', 'maxWorkers: resolveTestWorkers({ ci: 3, local: 3 }).source'],
        ['a shorthand property', 'maxWorkers'],
        ['a quoted key', "'maxWorkers': resolveTestWorkers({ ci: 3, local: 3 }).workers"],
        ['a ternary', 'maxWorkers: x ? 1 : resolveTestWorkers({ ci: 3, local: 3 }).workers']
    ])('fails maxWorkers set as %s', (_label, expr) => {
        const source = `export default { test: { ${expr} } };`;
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toContain('a');
    });

    it('fails a numeric literal on a fileParallelism: false config too', () => {
        const source = 'export default { test: { fileParallelism: false, maxWorkers: 1 } };';
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toEqual(['a']);
    });

    it('does not take fileParallelism: false || x as the literal', () => {
        const source = 'export default { test: { fileParallelism: false || x } };';
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it('does not read a glob like **/*.ts as a comment that hides a violation', () => {
        const source = `export default { test: { exclude: ['**/*.d.ts'], maxWorkers: 3, x: '**/out/**' } };`;
        expect(checkConfigSource({ file: 'a.ts', source }).map((v) => v.predicate)).toContain('a');
    });
});

/** Builds a throwaway git tree with the given files. */
function makeTree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'worker-cap-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'pipe' });
    return root;
}

describe('run', () => {
    it('is clean on a tree whose configs use the helper', () => {
        const root = makeTree({ files: { 'packages/a/vitest.config.ts': HELPER_CONFIG } });
        expect(run({ root, minConfigs: 1 }).exitCode).toBe(0);
    });

    it('fails and names the offending file', () => {
        const root = makeTree({
            files: {
                'packages/a/vitest.config.ts': HELPER_CONFIG,
                'packages/b/vitest.config.ts': 'export default { test: { maxWorkers: 3 } };'
            }
        });
        const result = run({ root, minConfigs: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('packages/b/vitest.config.ts');
    });

    it.each([
        'infra/x/vitest.config.ts',
        'packages/a/vitest.config.mjs',
        'packages/a/vitest.integration.config.mts',
        'packages/a/vitest.config.js'
    ])('scans %s (a numeric literal there fails)', (file) => {
        const root = makeTree({ files: { [file]: 'export default { test: { maxWorkers: 2 } };' } });
        const result = run({ root, minConfigs: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(file);
    });

    it('does not scan test files or configs outside the four roots', () => {
        const root = makeTree({
            files: {
                'packages/a/vitest.config.ts': HELPER_CONFIG,
                'packages/a/vitest.config.test.ts': 'maxWorkers: 3',
                'tools/vitest.config.ts': 'maxWorkers: 3'
            }
        });
        expect(run({ root, minConfigs: 1 }).exitCode).toBe(0);
    });

    it('fails closed when it finds fewer configs than the floor', () => {
        const root = makeTree({ files: { 'packages/a/vitest.config.ts': HELPER_CONFIG } });
        expect(run({ root, minConfigs: 5 }).exitCode).toBe(1);
    });

    it('has a default floor equal to the real config count', () => {
        const result = run({ root: repoRoot });
        const count = Number(/OK: (\d+) vitest/.exec(result.output)?.[1]);
        expect(run({ root: repoRoot, minConfigs: count }).exitCode).toBe(0);
        expect(run({ root: repoRoot, minConfigs: count + 1 }).exitCode).toBe(1);
        expect(count).toBe(41);
    });

    it('is green on the real repository', () => {
        const result = run({ root: repoRoot });
        expect(result.output).toContain('OK:');
        expect(result.exitCode).toBe(0);
    });
});

describe('wiring', () => {
    it('is listed in the root check:guards chain and has its own script', () => {
        const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        expect(pkg.scripts['check:vitest-worker-cap']).toBe(
            'tsx scripts/check-vitest-worker-cap.ts'
        );
        expect(pkg.scripts['check:guards']).toContain('pnpm check:vitest-worker-cap');
    });

    it('runs as its own step in the CI Guards job', () => {
        const ci = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
        expect(ci).toMatch(/run: pnpm check:vitest-worker-cap\s*$/m);
    });
});
