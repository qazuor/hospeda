/**
 * @fileoverview Tests for the vitest worker-cap guard: each predicate fails on
 * its mutation, clean shapes pass, the real tree is green, and the guard is
 * wired into `check:guards` and its own CI Guards step. Predicate (c) (HOS-2803,
 * T-2.9) rejects `retry` in a config, with a self-expiring allowlist.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkConfigSource, checkRetrySource, run, setsRetry } from '../check-vitest-worker-cap.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Throwaway trees do not hold the real allowlisted file, so they run with none. */
const NO_ALLOWLIST: ReadonlyMap<string, string> = new Map();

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

describe('setsRetry (predicate c)', () => {
    it.each([
        ['a plain key', 'export default { test: { retry: 1 } };'],
        ['a zero value (still a key)', 'export default { test: { retry: 0 } };'],
        ['an env-dependent value', 'export default { test: { retry: isCi ? 2 : 0 } };'],
        ['a single-quoted key', "export default { test: { 'retry': 1 } };"],
        ['a double-quoted key', 'export default { test: { "retry": 1 } };'],
        ['a computed key', "export default { test: { ['retry']: 1 } };"],
        [
            'a shorthand property',
            'const retry = 1;\nexport default { test: { globals: false, retry } };'
        ],
        [
            'a key on its own line',
            'export default {\n    test: {\n        retry:\n            1\n    }\n};'
        ],
        ['an assignment', 'const config = { test: {} };\nconfig.test.retry = 2;'],
        ['a bracket assignment', "const test = {};\ntest['retry'] = 2;"]
    ])('detects %s', (_label, source) => {
        expect(setsRetry({ source })).toBe(true);
    });

    it.each([
        ['a comment', '// retry: 1\n/* retry: 2 */\nexport default { test: {} };'],
        ['a string', "export default { test: { include: ['retry: 1', '**/retry.test.ts'] } };"],
        ['a longer identifier', 'export default { test: { retryDelay: 1, noRetry: true } };'],
        ['a comparison', 'if (x.retry === 1) {}'],
        ['a CLI flag in a string', "const args = ['--retry=1'];"]
    ])('ignores %s', (_label, source) => {
        expect(setsRetry({ source })).toBe(false);
    });
});

describe('checkRetrySource', () => {
    const allowlist = new Map([['packages/old/vitest.config.ts', 'T-x removes it']]);

    it('fails a config that adds retry, naming the flake rule and flake-hunt', () => {
        const source = `${HELPER_CONFIG}\nexport const extra = { test: { retry: 1 } };`;
        const result = checkRetrySource({
            file: 'packages/new/vitest.config.ts',
            source,
            allowlist
        });
        expect(result).toHaveLength(1);
        expect(result[0]?.predicate).toBe('c');
        expect(result[0]?.detail).toContain('Flaky tests');
        expect(result[0]?.detail).toContain('flake-hunt.yml');
    });

    it('accepts an allowlisted config that still sets retry', () => {
        const source = 'export default { test: { retry: 1 } };';
        expect(
            checkRetrySource({ file: 'packages/old/vitest.config.ts', source, allowlist })
        ).toEqual([]);
    });

    it('fails an allowlisted config that no longer sets retry (stale entry)', () => {
        const result = checkRetrySource({
            file: 'packages/old/vitest.config.ts',
            source: HELPER_CONFIG,
            allowlist
        });
        expect(result.map((v) => v.detail).join('')).toContain('remove its RETRY_ALLOWLIST entry');
    });

    it('accepts a config without retry', () => {
        expect(checkRetrySource({ file: 'a.ts', source: HELPER_CONFIG, allowlist })).toEqual([]);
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
        expect(run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST }).exitCode).toBe(0);
    });

    it('fails and names the offending file', () => {
        const root = makeTree({
            files: {
                'packages/a/vitest.config.ts': HELPER_CONFIG,
                'packages/b/vitest.config.ts': 'export default { test: { maxWorkers: 3 } };'
            }
        });
        const result = run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST });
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
        const result = run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST });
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
        expect(run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST }).exitCode).toBe(0);
    });

    it('fails a config that adds retry (fixture) and names it', () => {
        const root = makeTree({
            files: {
                'packages/a/vitest.config.ts': HELPER_CONFIG,
                'apps/b/vitest.config.ts': HELPER_CONFIG.replace('test: {', 'test: { retry: 1,')
            }
        });
        const result = run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (c) apps/b/vitest.config.ts');
        expect(result.output).not.toContain('FAIL (a)');
    });

    it.each([
        'vitest.config.ts',
        'vitest.shared.config.ts'
    ])('fails a retry in the root %s', (file) => {
        const root = makeTree({
            files: {
                'packages/a/vitest.config.ts': HELPER_CONFIG,
                [file]: 'export const shared = { test: { retry: 1 } };'
            }
        });
        const result = run({ root, minConfigs: 1, retryAllowlist: NO_ALLOWLIST });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`FAIL (c) ${file}`);
    });

    it('fails an allowlist entry whose file no longer exists', () => {
        const root = makeTree({ files: { 'packages/a/vitest.config.ts': HELPER_CONFIG } });
        const result = run({
            root,
            minConfigs: 1,
            retryAllowlist: new Map([['packages/gone/vitest.config.ts', 'reason']])
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (c) packages/gone/vitest.config.ts');
    });

    it('allows only the service-core retry on the real tree, and only until T-2.8', () => {
        expect(run({ root: repoRoot }).output).toContain('allowlist (1 entry)');
        const strict = run({ root: repoRoot, retryAllowlist: NO_ALLOWLIST });
        expect(strict.exitCode).toBe(1);
        expect(strict.output).toContain('FAIL (c) packages/service-core/vitest.config.ts');
        expect(strict.output.match(/FAIL \(c\)/g)).toHaveLength(1);
    });

    it('fails closed when it finds fewer configs than the floor', () => {
        const root = makeTree({ files: { 'packages/a/vitest.config.ts': HELPER_CONFIG } });
        expect(run({ root, minConfigs: 5, retryAllowlist: NO_ALLOWLIST }).exitCode).toBe(1);
    });

    it('has a default floor equal to the real config count', () => {
        const result = run({ root: repoRoot });
        const count = Number(/OK: (\d+) vitest/.exec(result.output)?.[1]);
        expect(run({ root: repoRoot, minConfigs: count }).exitCode).toBe(0);
        expect(run({ root: repoRoot, minConfigs: count + 1 }).exitCode).toBe(1);
        expect(count).toBe(42);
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
