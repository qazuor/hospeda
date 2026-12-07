/**
 * @file check-vitest-shard-env.ts
 * @description GUARD (HOS-2802 / HOS-2799 T-1.2): CI shards vitest through the
 * `VITEST_SHARD` variable, never through a `-- --shard=N/M` passthrough.
 *
 * ## Why
 *
 * turbo hashes passthrough args into EVERY task of the run, `build` included. A
 * sharded `turbo run test -- --shard=1/5` therefore hashed `@repo/schemas#build`
 * differently from the Build job and rebuilt the monorepo in every shard. The
 * shard now travels in `VITEST_SHARD`, which sits in the `env` of the test tasks
 * only, and each package script expands it into `--shard=`. A script that forgets
 * the expansion runs the WHOLE suite in every shard (slow, and it double-counts
 * coverage) without failing anything, which is what this guard exists to catch.
 *
 * ## Predicates
 *
 * (a) Every `test` and `test:coverage` script of a tracked `apps/*` or
 *     `packages/*` `package.json` that runs `vitest` contains
 *     `${VITEST_SHARD:+--shard=$VITEST_SHARD}`. So do the integration scripts CI
 *     shards, listed in {@link SHARDED_INTEGRATION_SCRIPTS}.
 * (b) `.github/workflows/ci.yml` has no `turbo run test*` command that also passes
 *     `--shard` (line continuations are joined first).
 * (c) `turbo.json` declares `VITEST_SHARD` in the `env` of `test`, `test:coverage`,
 *     `test:integration` and `test:integration:coverage`. Without it turbo's strict
 *     mode strips the variable and the shard silently does nothing.
 *
 * ## What it cannot see
 *
 * - A script that mentions the expansion in a position vitest never reads (inside
 *   an `echo`, after `;`). It checks for the exact text, not for what runs.
 * - A package whose `test` script wraps vitest in another command (`tsx run-tests.ts`)
 *   is not a vitest script to this guard and is skipped.
 * - A newly sharded integration script that is not in
 *   {@link SHARDED_INTEGRATION_SCRIPTS}: the list is frozen by hand.
 * - A shard passthrough built from a shell variable, or written in a workflow other
 *   than `ci.yml`.
 * - That a CI step actually sets `VITEST_SHARD` on the steps that need it.
 *
 * Fewer than {@link MIN_VITEST_SCRIPTS} scripts found is an untrustworthy scan and
 * fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Count of vitest `test`/`test:coverage` scripts when this guard was written. */
const MIN_VITEST_SCRIPTS = 54;

/** The exact expansion every sharded script carries. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: a literal shell expansion, not a JS template.
export const SHARD_EXPANSION = '${VITEST_SHARD:+--shard=$VITEST_SHARD}';

/** Integration scripts that CI shards, by package.json path. Frozen by hand. */
export const SHARDED_INTEGRATION_SCRIPTS: Readonly<Record<string, readonly string[]>> = {
    'apps/api/package.json': ['test:integration'],
    'packages/service-core/package.json': ['test:integration', 'test:integration:coverage']
};

const TURBO_TASKS_WITH_SHARD = [
    'test',
    'test:coverage',
    'test:integration',
    'test:integration:coverage'
] as const;

/** One predicate failure. */
export interface ShardEnvViolation {
    readonly predicate: 'a' | 'b' | 'c';
    readonly file: string;
    readonly detail: string;
}

/**
 * Checks one package.json's scripts (predicate a).
 *
 * @param input - The package.json path and its source text.
 * @returns The violations found and how many vitest scripts were inspected.
 */
export function checkPackageScripts({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): { readonly violations: readonly ShardEnvViolation[]; readonly inspected: number } {
    const scripts =
        (JSON.parse(source) as { readonly scripts?: Readonly<Record<string, string>> }).scripts ??
        {};
    const names = [
        ...(['test', 'test:coverage'] as const),
        ...(SHARDED_INTEGRATION_SCRIPTS[file] ?? [])
    ];
    const violations: ShardEnvViolation[] = [];
    let inspected = 0;
    for (const name of names) {
        const command = scripts[name];
        if (command === undefined) {
            if (SHARDED_INTEGRATION_SCRIPTS[file]?.includes(name)) {
                violations.push({
                    predicate: 'a',
                    file,
                    detail: `script "${name}" is listed as sharded but does not exist`
                });
            }
            continue;
        }
        if (!/\bvitest\b/.test(command)) continue;
        inspected += 1;
        if (!command.includes(SHARD_EXPANSION)) {
            violations.push({
                predicate: 'a',
                file,
                detail: `script "${name}" must contain ${SHARD_EXPANSION} (found: ${command})`
            });
        }
    }
    return { violations, inspected };
}

/**
 * Checks the workflow text (predicate b): no turbo test command passes `--shard`.
 *
 * @param input - The workflow path and its source text.
 * @returns The violations found.
 */
export function checkWorkflow({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly ShardEnvViolation[] {
    const joined = source.replace(/\\\r?\n\s*/g, ' ');
    return joined
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('#'))
        .filter((line) => /turbo run test\S*/.test(line) && /--shard\b/.test(line))
        .map((line) => ({
            predicate: 'b' as const,
            file,
            detail: `turbo test command passes --shard; use VITEST_SHARD: ${line.trim()}`
        }));
}

/**
 * Checks turbo.json (predicate c): the shard variable reaches the test tasks.
 *
 * @param input - The turbo.json path and its source text.
 * @returns The violations found.
 */
export function checkTurboEnv({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly ShardEnvViolation[] {
    const tasks =
        (
            JSON.parse(source) as {
                readonly tasks?: Readonly<Record<string, { readonly env?: readonly string[] }>>;
            }
        ).tasks ?? {};
    return TURBO_TASKS_WITH_SHARD.filter(
        (task) => !(tasks[task]?.env ?? []).includes('VITEST_SHARD')
    ).map((task) => ({
        predicate: 'c' as const,
        file,
        detail: `task "${task}" must list VITEST_SHARD in its env (strict mode would strip it)`
    }));
}

/** Lists tracked app and package manifests. */
function listManifests({ root }: { readonly root: string }): readonly string[] {
    const output = execFileSync(
        'git',
        ['ls-files', '-z', '--', 'apps/*/package.json', 'packages/*/package.json'],
        { cwd: root, encoding: 'utf8' }
    );
    return output
        .split('\0')
        .filter((file) => file !== '')
        .sort();
}

/**
 * Runs the guard over a tree.
 *
 * @param input - Optional repo root and script-count floor (injectable for tests).
 * @returns The exit code and the report text.
 */
export function run({
    root,
    minScripts
}: {
    readonly root?: string;
    readonly minScripts?: number;
} = {}): { readonly exitCode: 0 | 1; readonly output: string } {
    const repoRoot = root ?? resolve(import.meta.dirname, '..');
    const floor = minScripts ?? MIN_VITEST_SCRIPTS;
    const lines = [
        '=== GUARD: CI shards vitest through VITEST_SHARD, not a passthrough (HOS-2802) ==='
    ];
    const violations: ShardEnvViolation[] = [];
    let inspected = 0;
    for (const file of listManifests({ root: repoRoot })) {
        const result = checkPackageScripts({
            file,
            source: readFileSync(join(repoRoot, file), 'utf8')
        });
        violations.push(...result.violations);
        inspected += result.inspected;
    }
    violations.push(
        ...checkWorkflow({
            file: '.github/workflows/ci.yml',
            source: readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8')
        }),
        ...checkTurboEnv({
            file: 'turbo.json',
            source: readFileSync(join(repoRoot, 'turbo.json'), 'utf8')
        })
    );
    if (inspected < floor) {
        lines.push(`ERROR: only ${inspected} vitest script(s) found; expected at least ${floor}.`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    if (violations.length > 0) {
        for (const item of violations) {
            lines.push(`FAIL (${item.predicate}) ${item.file}: ${item.detail}`);
        }
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(
        `OK: ${inspected} vitest script(s) consume VITEST_SHARD; no shard passthrough in ci.yml.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
