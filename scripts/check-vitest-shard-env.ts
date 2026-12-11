/**
 * @file check-vitest-shard-env.ts
 * @description GUARD (HOS-2802 / HOS-2799 T-1.2): CI hands vitest its shard and its
 * flags through the `VITEST_SHARD` and `VITEST_ARGS` variables, never through a
 * `turbo run test* -- <args>` passthrough.
 *
 * ## Why
 *
 * turbo hashes passthrough args into EVERY task of the run, `build` included. A
 * `turbo run test -- --shard=1/5` (or just `-- --reporter=json`) therefore hashed
 * `@repo/schemas#build` differently from the Build job and rebuilt the monorepo in
 * every shard. The shard and the flags now travel in variables that sit in the `env`
 * of the test tasks only, and each package script expands them. A script that forgets
 * an expansion silently drops it (the whole suite runs in every shard, or the JSON
 * report the summary steps read is never written) without failing anything, which is
 * what this guard exists to catch.
 *
 * ## Predicates
 *
 * (a) Every `test` and `test:coverage` script of a tracked `apps/*` or
 *     `packages/*` `package.json` that runs `vitest` contains
 *     `${VITEST_SHARD:+--shard=$VITEST_SHARD}` and `$VITEST_ARGS`. So does every
 *     `test:integration*` script that runs vitest, except that only the ones listed
 *     in {@link SHARDED_INTEGRATION_SCRIPTS} need the shard expansion.
 * (b) `.github/workflows/ci.yml` has no command that runs a test task through turbo
 *     with a ` -- ` passthrough (line continuations are joined first). That is any
 *     `turbo ...` invocation whose arguments before ` -- ` include a task named
 *     `test` or `test:*` (`turbo run test`, `turbo run --filter=x test`,
 *     `turbo run build test`, `turbo test`), and any `pnpm test*` / `pnpm run test*`
 *     command, because the root `test*` scripts wrap turbo. The flags belong in
 *     `VITEST_ARGS`.
 * (c) `turbo.json` declares `VITEST_SHARD` and `VITEST_ARGS` in the `env` of `test`,
 *     `test:coverage`, `test:integration` and `test:integration:coverage`. Without
 *     them turbo's strict mode strips the variables and they silently do nothing.
 * (d) In a script that predicate (a) inspects, a bare `--coverage` flag comes BEFORE
 *     `$VITEST_ARGS`. vitest reads a later bare `--coverage` as `coverage: true` and
 *     drops every `--coverage.*` flag before it. The CI coverage legs send
 *     `--coverage.thresholds.*=0` in `VITEST_ARGS`, so with the wrong order each shard
 *     was held to its package's full-suite threshold and every coverage run failed
 *     (2026-12-11, `@repo/content-moderation`).
 *
 * Both expansions are matched as whole tokens: `$VITEST_ARGS_FOO` does not satisfy
 * `$VITEST_ARGS`. `$VITEST_ARGS` is expanded unquoted on purpose: sh splits it into separate flags.
 * The consequence is that a flag value must never contain a space.
 *
 * ## What it cannot see
 *
 * - A script that mentions an expansion in a position vitest never reads (inside an
 *   `echo`, after `;`). It checks for the exact text, not for what runs.
 * - A package whose `test` script wraps vitest in another command (`tsx run-tests.ts`)
 *   is not a vitest script to this guard and is skipped.
 * - A newly sharded integration script that is not in
 *   {@link SHARDED_INTEGRATION_SCRIPTS}: the list is frozen by hand.
 * - A passthrough built from a shell variable, or written in a workflow other than
 *   `ci.yml`. A test task named by a variable or a `--filter` value is not seen, and
 *   neither is a turbo command split over lines without a trailing backslash.
 * - A `pnpm test* -- flags` command is flagged whether or not the script it names
 *   wraps turbo, so a legitimate direct vitest script would need this guard adjusted.
 * - That a CI step actually sets `VITEST_SHARD` / `VITEST_ARGS` where it needs them,
 *   or that a flag value has no space.
 *
 * Fewer than {@link MIN_VITEST_SCRIPTS} scripts found is an untrustworthy scan and
 * fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Count of vitest scripts (test, test:coverage, test:integration*) when this guard was written. */
const MIN_VITEST_SCRIPTS = 57;

/** The exact shard expansion every sharded script carries. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: a literal shell expansion, not a JS template.
export const SHARD_EXPANSION = '${VITEST_SHARD:+--shard=$VITEST_SHARD}';

/** The flags expansion every vitest test script carries (unquoted on purpose). */
export const ARGS_EXPANSION = '$VITEST_ARGS';

/** Integration scripts that CI shards, by package.json path. Frozen by hand. */
export const SHARDED_INTEGRATION_SCRIPTS: Readonly<Record<string, readonly string[]>> = {
    'apps/api/package.json': ['test:integration'],
    'packages/service-core/package.json': ['test:integration', 'test:integration:coverage']
};

/** A whole-token `$VITEST_ARGS` (not `$VITEST_ARGS_FOO`, not an escaped `\$`). */
const ARGS_TOKEN = /(?<![\w$\\])\$VITEST_ARGS(?![\w])/;

/** A whole-token bare `--coverage` flag (not `--coverage.enabled`, not `--coverage=...`). */
const BARE_COVERAGE_TOKEN = /(?<!\S)--coverage(?!\S)/;

/** The integration scripts turbo runs (`:watch` and other variants are local-only). */
const INTEGRATION_SCRIPT = /^test:integration(?::coverage)?$/;

const TURBO_TASKS_WITH_ENV = [
    'test',
    'test:coverage',
    'test:integration',
    'test:integration:coverage'
] as const;

/** One predicate failure. */
export interface ShardEnvViolation {
    readonly predicate: 'a' | 'b' | 'c' | 'd';
    readonly file: string;
    readonly detail: string;
}

/** True when the command carries the exact shard expansion as a whole token. */
function hasShardExpansion({ command }: { readonly command: string }): boolean {
    const at = command.indexOf(SHARD_EXPANSION);
    return at !== -1 && !/[\w$]/.test(command[at - 1] ?? ' ');
}

/**
 * True when the line runs a test task through turbo, or a root `pnpm test*` script,
 * with a ` -- ` passthrough.
 */
function passesThroughToTest({ line }: { readonly line: string }): boolean {
    const turbo = /(?:^|[\s;&|(])turbo\s(.*)$/.exec(line);
    if (turbo?.[1] !== undefined) {
        const parts = turbo[1].split(' -- ');
        if (parts.length > 1) {
            const tasks = (parts[0] ?? '')
                .split(/\s+/)
                .filter((token) => token !== '' && !token.startsWith('-'));
            if (tasks.some((token) => /^test(?::[\w:-]+)?$/.test(token))) return true;
        }
    }
    return /(?:^|[\s;&|(])pnpm\s+(?:run\s+)?test(?::[\w:-]*)?(?:\s[^|]*)?\s--\s/.test(line);
}

/**
 * Checks one package.json's scripts (predicates a and d).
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
    const sharded = SHARDED_INTEGRATION_SCRIPTS[file] ?? [];
    const names = [
        'test',
        'test:coverage',
        ...Object.keys(scripts).filter((name) => INTEGRATION_SCRIPT.test(name)),
        ...sharded
    ].filter((name, index, all) => all.indexOf(name) === index);
    const violations: ShardEnvViolation[] = [];
    let inspected = 0;
    for (const name of names) {
        const command = scripts[name];
        if (command === undefined) {
            if (sharded.includes(name)) {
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
        const needsShard = !name.startsWith('test:integration') || sharded.includes(name);
        if (needsShard && !hasShardExpansion({ command })) {
            violations.push({
                predicate: 'a',
                file,
                detail: `script "${name}" must contain ${SHARD_EXPANSION} (found: ${command})`
            });
        }
        if (!ARGS_TOKEN.test(command)) {
            violations.push({
                predicate: 'a',
                file,
                detail: `script "${name}" must contain ${ARGS_EXPANSION} (found: ${command})`
            });
        }
        const coverageAt = command.search(BARE_COVERAGE_TOKEN);
        const argsAt = command.search(ARGS_TOKEN);
        if (coverageAt !== -1 && argsAt !== -1 && coverageAt > argsAt) {
            violations.push({
                predicate: 'd',
                file,
                detail: `script "${name}" must put --coverage before ${ARGS_EXPANSION}, or vitest drops the --coverage.* flags in it (found: ${command})`
            });
        }
    }
    return { violations, inspected };
}

/**
 * Checks the workflow text (predicate b): no test command has a ` -- ` passthrough.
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
        .filter((line) => passesThroughToTest({ line }))
        .map((line) => ({
            predicate: 'b' as const,
            file,
            detail: `test command has a ' -- ' passthrough; use VITEST_SHARD / VITEST_ARGS: ${line.trim()}`
        }));
}

/**
 * Checks turbo.json (predicate c): both variables reach the test tasks.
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
    // A `<pkg>#<task>` entry REPLACES the generic task definition, env included, so a
    // per-package override of a test task must repeat both variables (HOS-2802 T-1.3).
    const overrides = Object.keys(tasks).filter((key) => {
        const separator = key.indexOf('#');
        return (
            separator !== -1 &&
            (TURBO_TASKS_WITH_ENV as readonly string[]).includes(key.slice(separator + 1))
        );
    });
    return [...TURBO_TASKS_WITH_ENV, ...overrides].flatMap((task) =>
        (['VITEST_SHARD', 'VITEST_ARGS'] as const)
            .filter((name) => !(tasks[task]?.env ?? []).includes(name))
            .map((name) => ({
                predicate: 'c' as const,
                file,
                detail: `task "${task}" must list ${name} in its env (strict mode would strip it)`
            }))
    );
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
        '=== GUARD: CI passes vitest its shard and flags through env, not a passthrough (HOS-2802) ==='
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
        `OK: ${inspected} vitest script(s) consume VITEST_SHARD / VITEST_ARGS; no turbo passthrough in ci.yml.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
