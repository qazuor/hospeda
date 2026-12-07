/**
 * @fileoverview Tests for the vitest shard-env guard: each predicate fails on its
 * mutation, clean shapes pass, the real tree is green, and the guard is wired into
 * `check:guards` and its own CI Guards step.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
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
const GOOD = `vitest run ${SHARD_EXPANSION} --passWithNoTests`;

describe('checkPackageScripts (predicate a)', () => {
    it('accepts test and test:coverage that carry the expansion', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: GOOD, 'test:coverage': `${GOOD} --coverage` })
        });
        expect(result.violations).toEqual([]);
        expect(result.inspected).toBe(2);
    });

    it('fails a test script without the expansion (mutation: expansion removed)', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: 'vitest run --passWithNoTests' })
        });
        expect(result.violations.map((v) => v.predicate)).toEqual(['a']);
    });

    it('fails a test:coverage script without the expansion', () => {
        const result = checkPackageScripts({
            file: 'packages/a/package.json',
            source: manifest({ test: GOOD, 'test:coverage': 'vitest run --coverage' })
        });
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]?.detail).toContain('test:coverage');
    });

    it('fails a near-miss expansion (wrong operator or variable)', () => {
        for (const bad of [
            'vitest run ${VITEST_SHARD:-}',
            'vitest run ${VITEST_SHARDS:+--shard=$VITEST_SHARDS}',
            'vitest run --shard=$VITEST_SHARD'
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

    it('does not require the expansion on an unsharded integration script', () => {
        const result = checkPackageScripts({
            file: 'packages/db/package.json',
            source: manifest({ test: GOOD, 'test:integration': 'vitest run --config x.ts' })
        });
        expect(result.violations).toEqual([]);
    });

    it('requires the expansion on the sharded integration scripts', () => {
        const result = checkPackageScripts({
            file: 'packages/service-core/package.json',
            source: manifest({
                test: GOOD,
                'test:integration': 'vitest run --config x.ts',
                'test:integration:coverage': `vitest run ${SHARD_EXPANSION} --config x.ts --coverage`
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

describe('checkWorkflow (predicate b)', () => {
    const file = '.github/workflows/ci.yml';

    it('accepts a turbo test command with no shard argument', () => {
        const source = `run: |\n  pnpm turbo run test --concurrency=4 -- \\\n    --reporter=default`;
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it('fails a passthrough --shard on the same line', () => {
        const source =
            'run: pnpm turbo run test:integration --filter=x -- --shard=${{ matrix.shard }}';
        expect(checkWorkflow({ file, source }).map((v) => v.predicate)).toEqual(['b']);
    });

    it('fails a passthrough --shard on a continuation line', () => {
        const source = `run: |\n  pnpm turbo run test:coverage --concurrency=4 -- \\\n    --shard=\${{ matrix.shard }}/5 \\\n    --reporter=default`;
        expect(checkWorkflow({ file, source })).toHaveLength(1);
    });

    it('ignores comments that mention the old passthrough', () => {
        const source = '# was: pnpm turbo run test -- --shard=1/5';
        expect(checkWorkflow({ file, source })).toEqual([]);
    });

    it('ignores a --shard on a command that is not a turbo test run', () => {
        expect(checkWorkflow({ file, source: 'run: pnpm exec vitest run --shard=1/2' })).toEqual(
            []
        );
    });
});

describe('checkTurboEnv (predicate c)', () => {
    const task = { env: ['VITEST_SHARD'] };
    const full = {
        tasks: {
            test: task,
            'test:coverage': task,
            'test:integration': task,
            'test:integration:coverage': task
        }
    };

    it('accepts turbo.json that passes the variable to all four tasks', () => {
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(full) })).toEqual([]);
    });

    it('fails a task that lost VITEST_SHARD (strict mode would strip it)', () => {
        const mutated = { tasks: { ...full.tasks, 'test:integration': { env: ['X'] } } };
        const result = checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('test:integration');
    });

    it('fails a task with no env at all', () => {
        const mutated = { tasks: { ...full.tasks, test: {} } };
        expect(checkTurboEnv({ file: 'turbo.json', source: JSON.stringify(mutated) })).toHaveLength(
            1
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
            { env: ['VITEST_SHARD'] }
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
