/**
 * @fileoverview Tests for the vitest shard/args env guard: each predicate fails on its
 * mutation, clean shapes pass, the real tree is green, and the guard is wired into
 * `check:guards` and its own CI Guards step.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    ARGS_EXPANSION,
    checkPackageScripts,
    checkTurboEnv,
    checkWorkflow,
    run,
    SHARD_EXPANSION
} from '../check-vitest-shard-env.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const manifest = (scripts: Record<string, string>): string => JSON.stringify({ scripts });
const GOOD = `vitest run ${SHARD_EXPANSION} ${ARGS_EXPANSION} --passWithNoTests`;
const GOOD_COVERAGE = `vitest run --coverage ${SHARD_EXPANSION} ${ARGS_EXPANSION} --passWithNoTests`;

describe('checkPackageScripts (predicate a)', () => {
    it('accepts test and test:coverage that carry both expansions', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: GOOD, 'test:coverage': GOOD_COVERAGE })
        });
        expect(result.violations).toEqual([]);
        expect(result.inspected).toBe(2);
    });

    it('fails a test script without the shard expansion (mutation: expansion removed)', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: `vitest run ${ARGS_EXPANSION} --passWithNoTests` })
        });
        expect(result.violations.map((v) => v.predicate)).toEqual(['a']);
        expect(result.violations[0]?.detail).toContain(SHARD_EXPANSION);
    });

    it('fails a test script without $VITEST_ARGS (mutation: args expansion removed)', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: `vitest run ${SHARD_EXPANSION} --passWithNoTests` })
        });
        expect(result.violations.map((v) => v.predicate)).toEqual(['a']);
        expect(result.violations[0]?.detail).toContain(ARGS_EXPANSION);
    });

    it('does not accept a longer variable name as $VITEST_ARGS', () => {
        for (const bad of [
            `vitest run ${SHARD_EXPANSION} $VITEST_ARGS_FOO`,
            `vitest run ${SHARD_EXPANSION} $VITEST_ARGSX --passWithNoTests`,
            `vitest run ${SHARD_EXPANSION} \\$VITEST_ARGS`
        ]) {
            const result = checkPackageScripts({
                file: 'packages/a/package.json',
                source: manifest({ test: bad })
            });
            expect(result.violations, bad).toHaveLength(1);
            expect(result.violations[0]?.detail).toContain(ARGS_EXPANSION);
        }
    });

    it('does not accept a glued prefix as the shard expansion', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: `vitest run X${SHARD_EXPANSION} ${ARGS_EXPANSION}` })
        });
        expect(result.violations).toHaveLength(1);
    });

    it('fails a test:coverage script missing either expansion', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: GOOD, 'test:coverage': 'vitest run --coverage' })
        });
        expect(result.violations).toHaveLength(2);
        expect(result.violations.every((v) => v.detail.includes('"test:coverage"'))).toBe(true);
    });

    it('fails a near-miss shard expansion (wrong operator or variable)', () => {
        for (const bad of [
            `vitest run \${VITEST_SHARD:-} ${ARGS_EXPANSION}`,
            `vitest run \${VITEST_SHARDS:+--shard=$VITEST_SHARDS} ${ARGS_EXPANSION}`,
            `vitest run --shard=$VITEST_SHARD ${ARGS_EXPANSION}`
        ]) {
            const result = checkPackageScripts({
                file: 'packages/a/package.json',
                source: manifest({ test: bad })
            });
            expect(result.violations, bad).toHaveLength(1);
        }
    });

    it('skips a script that does not run vitest', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: 'tsx run-tests.ts' })
        });
        expect(result).toEqual({ violations: [], inspected: 0 });
    });

    it('requires only $VITEST_ARGS on an unsharded integration script', () => {
        const ok = checkPackageScripts({
            file: 'packages/db/package.json',
            source: manifest({
                test: GOOD,
                'test:integration': `vitest run ${ARGS_EXPANSION} --config x.ts`
            })
        });
        expect(ok.violations).toEqual([]);
        const missing = checkPackageScripts({
            file: 'packages/db/package.json',
            source: manifest({ test: GOOD, 'test:integration': 'vitest run --config x.ts' })
        });
        expect(missing.violations).toHaveLength(1);
        expect(missing.violations[0]?.detail).toContain(ARGS_EXPANSION);
    });

    it('does not inspect local-only integration variants such as :watch', () => {
        const result = checkPackageScripts({
            file: 'packages/db/package.json',
            source: manifest({ test: GOOD, 'test:integration:watch': 'vitest --config x.ts' })
        });
        expect(result).toEqual({ violations: [], inspected: 1 });
    });

    it('requires the shard expansion on the sharded integration scripts', () => {
        const result = checkPackageScripts({
            file: 'packages/service-core/package.json',
            source: manifest({
                test: GOOD,
                'test:integration': `vitest run ${ARGS_EXPANSION} --config x.ts`,
                'test:integration:coverage': `vitest run --coverage ${SHARD_EXPANSION} ${ARGS_EXPANSION} --config x.ts`
            })
        });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]?.detail).toContain('"test:integration"');
    });

    it('fails when a listed sharded script has disappeared', () => {
        const result = checkPackageScripts({
            file: 'apps/api/package.json',
            source: manifest({ test: GOOD })
        });
        expect(result.violations[0]?.detail).toContain('does not exist');
    });
});

describe('checkPackageScripts (predicate d)', () => {
    it('fails a bare --coverage after $VITEST_ARGS (mutation: the 2026-12-11 order)', () => {
        for (const bad of [
            `${GOOD} --coverage`,
            `vitest run ${SHARD_EXPANSION} ${ARGS_EXPANSION} --coverage --passWithNoTests`
        ]) {
            const result = checkPackageScripts({
                file: 'packages/a/package.json',
                source: manifest({ test: GOOD, 'test:coverage': bad })
            });
            expect(result.violations.map((v) => v.predicate)).toEqual(['d']);
            expect(result.violations[0]?.detail).toContain('"test:coverage"');
        }
    });

    it('applies to the integration coverage script too', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({
                test: GOOD,
                'test:integration:coverage': `vitest run ${ARGS_EXPANSION} --config x.ts --coverage`
            })
        });
        expect(result.violations.map((v) => v.predicate)).toEqual(['d']);
    });

    it('accepts --coverage first, and dotted --coverage.* flags anywhere', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({
                test: `${GOOD} --coverage.enabled=false`,
                'test:coverage': `${GOOD_COVERAGE} --coverage.reporter=json`
            })
        });
        expect(result.violations).toEqual([]);
    });
});

describe('checkWorkflow (predicate b)', () => {
    const file = '.github/workflows/ci.yml';

    it('accepts a turbo test command with no passthrough', () => {
        const source = 'run: pnpm turbo run test --concurrency=4 2>&1 | tee x.log';
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it('accepts turbo flags before the task filter (no passthrough marker)', () => {
        const source = 'run: pnpm turbo run test:integration --filter=hospeda-api --concurrency=2';
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it.each([
        ['a filter before the task', 'run: pnpm turbo run --filter=x test -- --reporter=json'],
        ['several tasks', 'run: pnpm turbo run build test -- --reporter=json'],
        ['the task right after turbo', 'run: pnpm turbo test -- --reporter=json'],
        ['a task with a suffix after flags', 'run: turbo run -F x test:coverage --force -- --x'],
        ['pnpm test', 'run: pnpm test -- --shard=1/5'],
        ['pnpm run test:coverage', 'run: pnpm run test:coverage --silent -- --coverage'],
        ['a command after a pipe-free prefix', 'run: set -e; pnpm turbo run test -- --x']
    ])('fails a passthrough with %s', (_label, source) => {
        expect(checkWorkflow({ file, source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it.each([
        ['a build with a passthrough (not a test task)', 'run: pnpm turbo run build -- --x'],
        ['pnpm test with no passthrough', 'run: pnpm test:cutover-db --reporter=default'],
        ['a task named like a test', 'run: pnpm turbo run contest -- --x'],
        ['a pnpm script that is not a test', 'run: pnpm check:guards -- --x'],
        ['a test word only inside a flag value', 'run: pnpm turbo run build --filter=test -- --x']
    ])('does not flag %s', (_label, source) => {
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it('fails a passthrough --shard on the same line', () => {
        const source =
            'run: pnpm turbo run test:integration --filter=x -- --shard=${{ matrix.shard }}';
        expect(checkWorkflow({ file, source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it('fails a passthrough of reporter flags alone (they hash into every build too)', () => {
        const source = 'run: pnpm turbo run test --concurrency=4 -- --reporter=default';
        expect(checkWorkflow({ file, source })).toHaveLength(1);
    });

    it('fails a passthrough on a continuation line', () => {
        const source = `run: |\n  pnpm turbo run test:coverage --concurrency=4 -- \\\n    --reporter=default`;
        expect(checkWorkflow({ file, source })).toHaveLength(1);
    });

    it('ignores comments that mention the old passthrough', () => {
        const source = '# was: pnpm turbo run test -- --shard=1/5';
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it('ignores a passthrough on a command that is not a turbo test run', () => {
        expect(checkWorkflow({ file, source: 'run: pnpm turbo run build -- --x' })).toEqual([]);
    });
});

describe('checkTurboEnv (predicate c)', () => {
    const task = { env: ['VITEST_SHARD', 'VITEST_ARGS'] };
    const full = {
        tasks: {
            test: task,
            'test:coverage': task,
            'test:integration': task,
            'test:integration:coverage': task
        }
    };

    it('accepts turbo.json that passes both variables to all four tasks', () => {
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(full) })).toEqual([]);
    });

    it('fails a task that lost VITEST_SHARD', () => {
        const mutated = {
            tasks: { ...full.tasks, 'test:integration': { env: ['VITEST_ARGS'] } }
        };
        const result = checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('VITEST_SHARD');
    });

    it('fails a task that lost VITEST_ARGS', () => {
        const mutated = { tasks: { ...full.tasks, test: { env: ['VITEST_SHARD'] } } };
        const result = checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('VITEST_ARGS');
    });

    it('fails a task with no env at all', () => {
        const mutated = { tasks: { ...full.tasks, test: {} } };
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) })).toHaveLength(
            2
        );
    });

    it('accepts a per-package override that repeats both variables', () => {
        const withOverride = { tasks: { ...full.tasks, 'hospeda-api#test:integration': task } };
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(withOverride) })).toEqual(
            []
        );
    });

    it('fails a per-package override that dropped the variables (it replaces the generic task)', () => {
        const mutated = {
            tasks: { ...full.tasks, 'hospeda-api#test:integration': { env: ['VITEST_ARGS'] } }
        };
        const result = checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('hospeda-api#test:integration');
        expect(result[0]?.detail).toContain('VITEST_SHARD');
    });

    it('fails a per-package test:coverage override that dropped the variables', () => {
        const mutated = {
            tasks: { ...full.tasks, 'hospeda-api#test:coverage': { env: ['VITEST_SHARD'] } }
        };
        const result = checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('hospeda-api#test:coverage');
        expect(result[0]?.detail).toContain('VITEST_ARGS');
    });

    it('ignores a per-package override of a task that is not a test task', () => {
        const withBuild = { tasks: { ...full.tasks, 'admin#build': { outputs: ['x'] } } };
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(withBuild) })).toEqual(
            []
        );
    });
});

/** Builds a throwaway git tree with the given files. */
function makeTree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'shard-env-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'pipe' });
    return root;
}

const TURBO_OK = JSON.stringify({
    tasks: Object.fromEntries(
        ['test', 'test:coverage', 'test:integration', 'test:integration:coverage'].map((t) => [
            t,
            { env: ['VITEST_SHARD', 'VITEST_ARGS'] }
        ])
    )
});

describe('run', () => {
    const baseFiles = {
        'turbo.json': TURBO_OK,
        '.github/workflows/ci.yml': 'run: pnpm turbo run test --concurrency=4',
        'packages/a/package.json': manifest({ test: GOOD })
    };

    it('is clean on a minimal tree', () => {
        expect(run({ root: makeTree({ files: baseFiles }), minScripts: 1 }).exitCode).toBe(0);
    });

    it('fails and names the offending package', () => {
        const root = makeTree({
            files: { ...baseFiles, 'packages/b/package.json': manifest({ test: 'vitest run' }) }
        });
        const result = run({ root, minScripts: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('packages/b/package.json');
    });

    it('fails on a passthrough in the workflow', () => {
        const root = makeTree({
            files: {
                ...baseFiles,
                '.github/workflows/ci.yml': 'run: pnpm turbo run test -- --reporter=json'
            }
        });
        const result = run({ root, minScripts: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (b)');
    });

    it('fails closed when it finds fewer vitest scripts than the floor', () => {
        expect(run({ root: makeTree({ files: baseFiles }), minScripts: 5 }).exitCode).toBe(1);
    });

    it('has a default floor equal to the real script count', () => {
        const count = Number(/OK: (\d+) vitest/.exec(run({ root: repoRoot }).output)?.[1]);
        expect(run({ root: repoRoot, minScripts: count }).exitCode).toBe(0);
        expect(run({ root: repoRoot, minScripts: count + 1 }).exitCode).toBe(1);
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
        expect(pkg.scripts['check:vitest-shard-env']).toBe('tsx scripts/check-vitest-shard-env.ts');
        expect(pkg.scripts['check:guards']).toContain('pnpm check:vitest-shard-env');
    });

    it('runs as its own step in the CI Guards job', () => {
        const ci = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
        expect(ci).toMatch(/run: pnpm check:vitest-shard-env\s*$/m);
    });
});
