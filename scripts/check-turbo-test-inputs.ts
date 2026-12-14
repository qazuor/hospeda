/**
 * @file check-turbo-test-inputs.ts
 * @description GUARD (HOS-2802 / HOS-2799 T-1.3 + T-1.4): a turbo-cached test task
 * hashes every file its suites read, including the ones outside the package.
 *
 * ## Why
 *
 * turbo hashes a task from its `inputs`, its env and the hashes of its `dependsOn`
 * tasks. A test that reads a file outside its own package (a guard test that scans
 * `apps/` for an import, a migration test that loads `scripts/guards/*.json`) is only
 * protected when that file is in the hash. When it is not, a change to the file keeps
 * the cached "green", which is a false green. `test:integration` is cached since
 * T-1.3, so the cost of a missing input is a wrong CI verdict, not a slow job.
 *
 * `scripts/guards/turbo-test-inputs.json` holds the audit:
 * - `readers`: every test file that reads outside its package, frozen;
 * - `declared`: per turbo package and task, the external globs the audit relied on;
 * - `emptyReasons`: `<pkg>#<task>` keys that deliberately declare nothing, with the reason;
 * - `buildInputExceptions`: `<pkg>#build` keys allowed to drop `$TURBO_DEFAULT$`, with the reason.
 *
 * ## Predicates
 *
 * (a) The set of test files that read outside their package equals `readers`. The
 *     detection (an fs/process API plus a `../` literal, a `join`/`resolve` climbing out
 *     of its base, `process.cwd()` or a repo-root name) lives in
 *     `scripts/lib/turbo-test-readers.ts`; a file whose derived roots all stay inside its
 *     package carries the comment marker documented there. A new reader fails ("review it,
 *     declare its inputs, add it"); a listed file that no longer matches fails too, so the
 *     list only shrinks on purpose.
 * (b) Every reader is bound to a task (integration for the paths each package's
 *     integration vitest config includes, `test` otherwise, and `test:coverage` too for
 *     unit readers), and `declared[pkg][task]` exists for that exact task, or
 *     `emptyReasons["<pkg>#<task>"]` says why it is empty.
 * (c) Every glob in `declared[pkg][task]` is in the effective `inputs` of
 *     `<pkg>#<task>` in `turbo.json` (a `<pkg>#<task>` entry replaces the generic
 *     one, it does not merge with it).
 * (d) Every `test`, `test:coverage`, `test:integration` and `test:integration:coverage` definition,
 *     generic or per package, keeps `$TURBO_DEFAULT$` in its inputs. Without it the
 *     package's own files fall out of the hash.
 * (e) A definition that adds `$TURBO_ROOT$` globs also carries every
 *     {@link GENERATED_EXCLUDES} entry. A `$TURBO_ROOT$/packages/**` glob does not
 *     honour `.gitignore`, so without them `dist/`, `.turbo/` logs and generated
 *     files enter the hash, and the hash then differs between the job that built and
 *     the job that tests.
 * (f) Every integration task definition, generic or per package, lists
 *     {@link NONCE_ENV} in its `env`. A per-package entry replaces the generic one, so
 *     one that forgets it silently stops being re-run on `main` and dispatch.
 * (g) {@link NONCE_ENV} is in no other task's `env` or `passThroughEnv` and not in
 *     `globalEnv` or `globalPassThroughEnv`: anywhere else it is hashed into every
 *     `#build`, and every job rebuilds the monorepo on those runs.
 * (h) Every `build` and `<pkg>#build` definition keeps `$TURBO_DEFAULT$`, unless
 *     `buildInputExceptions` lists it with a reason. A narrowed build hash hides the
 *     package's source from every task that depends on it (`@repo/i18n` exports
 *     TypeScript source, so narrowing its build left `src/*.ts` out of every hash).
 * (i) Every test task definition (unit and integration, coverage included), generic or
 *     per package, lists {@link SHARD_ASSIGNMENT_INPUTS}. They decide which files each CI
 *     shard runs, so a refresh of the durations must miss the cache of every shard;
 *     otherwise the cached shards keep the old split, the others take the new one, and a
 *     file can run in none. The integration suites are cached too (T-1.3) and are
 *     sharded by duration since T-9.2's integration wiring.
 *
 * ## What it cannot see
 *
 * - A path built at run time from a non-literal part, or assembled in a helper module.
 *   Climbs through an unknown base are flagged, but only when written as literals.
 * - A file carrying the package-internal marker that later reads outside its package
 *   through a derived root. The marker is a claim reviewed once.
 * - A read made by a helper imported from another file: the helper is scanned on its
 *   own, but a test that calls `loadRepoFile('docs/x.md')` shows no literal.
 * - A cross-package IMPORT (`from '../../../seed/src/x'`, or a vitest `alias`). It is
 *   not an fs call. The declared lists cover the ones found by the audit, nothing
 *   stops a new one. A package outside the importing package's `dependsOn: ^build`
 *   closure is not in the hash.
 * - That a declared glob is wide enough for what the test actually reads. (c) only
 *   proves the glob is in `turbo.json`.
 * - Files under a `fixtures` or `__fixtures__` directory, and tests outside `apps/*`
 *   and `packages/*` (the root `scripts/` tests do not run through turbo).
 * - Environment, tool versions (Node, Postgres and Redis images) and the clock:
 *   none is a turbo input here.
 *
 * Fewer than {@link MIN_SCANNED_FILES} test files scanned is an untrustworthy scan
 * and fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageDirOf, readsOutsidePackage, taskOfReader } from './lib/turbo-test-readers.js';

export { readsOutsidePackage };

/** Test files scanned when this guard was written (7,945). */
const MIN_SCANNED_FILES = 7000;

/** The data file with the frozen readers and the declared globs, relative to the repo root. */
export const DATA_FILE = 'scripts/guards/turbo-test-inputs.json';

/** The test tasks whose definitions are checked. */
export const TEST_TASKS = [
    'test',
    'test:coverage',
    'test:integration',
    'test:integration:coverage'
] as const;

/** The tasks that carry the per-run nonce on `main` and dispatch runs (T-1.3, AC-F1-4). */
export const INTEGRATION_TASKS = ['test:integration', 'test:integration:coverage'] as const;

/**
 * The variable CI sets to `<run_id>-<run_attempt>` on `main` and dispatch runs and to the
 * empty string otherwise. It must sit in the `env` of the integration tasks only.
 */
export const NONCE_ENV = 'TURBO_INTEGRATION_NONCE';

/**
 * Generated or ignored paths a `$TURBO_ROOT$` glob must exclude: build output, turbo
 * logs, reports and generated files that exist in some jobs and not in others.
 */
export const GENERATED_EXCLUDES: readonly string[] = [
    '!$TURBO_ROOT$/**/node_modules/**',
    '!$TURBO_ROOT$/**/dist/**',
    '!$TURBO_ROOT$/**/.turbo/**',
    '!$TURBO_ROOT$/**/.output/**',
    '!$TURBO_ROOT$/**/.astro/**',
    '!$TURBO_ROOT$/**/.tanstack/**',
    '!$TURBO_ROOT$/**/.vitest-report/**',
    '!$TURBO_ROOT$/apps/*/coverage/**',
    '!$TURBO_ROOT$/packages/*/coverage/**',
    '!$TURBO_ROOT$/**/routeTree.gen.ts',
    '!$TURBO_ROOT$/packages/i18n/src/types.ts',
    '!$TURBO_ROOT$/**/build/**',
    '!$TURBO_ROOT$/**/tmp/**',
    '!$TURBO_ROOT$/**/.vite/**',
    '!$TURBO_ROOT$/**/test-results/**',
    '!$TURBO_ROOT$/**/playwright-report/**',
    '!$TURBO_ROOT$/**/.next/**',
    '!$TURBO_ROOT$/**/.nitro/**',
    '!$TURBO_ROOT$/**/.vinxi/**',
    '!$TURBO_ROOT$/**/*.tsbuildinfo'
];

/**
 * The test tasks that CI shards with `DurationSequencer` / `IntegrationDurationSequencer`
 * (HOS-2799 T-9.2): every test task, unit and integration. Predicate (i) therefore
 * applies to every definition {@link checkTaskDefinitions} inspects.
 */
export const SHARDED_TASKS = TEST_TASKS;

/** The files that decide a duration-balanced shard's file set (predicate (i)). */
export const SHARD_ASSIGNMENT_INPUTS: readonly string[] = [
    '$TURBO_ROOT$/vitest.duration-sequencer.ts',
    '$TURBO_ROOT$/test-durations/**'
];

/**
 * Shared test-runner inputs every test task lists; not audited externals. None of them
 * can match a generated file: the two configs are single files, and `test-durations/`
 * holds only the committed duration JSON that the shard sequencer reads (HOS-2799 T-9.2).
 */
const SHARED_TEST_INPUTS: ReadonlySet<string> = new Set([
    '$TURBO_ROOT$/vitest.shared.config.ts',
    '$TURBO_ROOT$/vitest.duration-sequencer.ts',
    '$TURBO_ROOT$/test-durations/**'
]);

const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\./;
const SCRIPT_FILE = /\.(?:ts|tsx|mts|js|mjs|cjs)$/;
const FIXTURE_DIR = /(?:^|\/)(?:fixtures|__fixtures__)\//;

/** One predicate failure. */
export interface TurboInputsViolation {
    readonly predicate: 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i';
    readonly detail: string;
}

/** The parsed data file. */
export interface TurboInputsData {
    readonly readers: readonly string[];
    readonly declared: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
    readonly emptyReasons?: Readonly<Record<string, string>>;
    readonly buildInputExceptions?: Readonly<Record<string, string>>;
}

/** The parts of `turbo.json` this guard reads. */
interface TurboConfig {
    readonly globalEnv?: readonly string[];
    readonly globalPassThroughEnv?: readonly string[];
    readonly tasks?: Readonly<
        Record<
            string,
            {
                readonly inputs?: readonly string[];
                readonly env?: readonly string[];
                readonly passThroughEnv?: readonly string[];
            }
        >
    >;
}

/** Lists the tracked test files this guard scans. */
function listTestFiles({ root }: { readonly root: string }): readonly string[] {
    return execFileSync('git', ['ls-files', '-z', '--', 'apps/*', 'packages/*'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024
    })
        .split('\0')
        .filter((file) => file !== '')
        .filter((file) => SCRIPT_FILE.test(file) && TEST_FILE.test(file))
        .filter((file) => !FIXTURE_DIR.test(file))
        .sort();
}

/**
 * Finds every external reader under a repo.
 *
 * @param input - The repo root and the test files to scan.
 * @returns The sorted repo-relative paths of the readers.
 */
export function findExternalReaders({
    root,
    files
}: {
    readonly root: string;
    readonly files: readonly string[];
}): readonly string[] {
    return files
        .filter((file) =>
            readsOutsidePackage({ file, source: readFileSync(join(root, file), 'utf8') })
        )
        .sort();
}

/** The effective inputs of a task: the per-package entry replaces the generic one. */
function effectiveInputs({
    turbo,
    pkg,
    task
}: {
    readonly turbo: TurboConfig;
    readonly pkg: string;
    readonly task: string;
}): readonly string[] | undefined {
    const tasks = turbo.tasks ?? {};
    return (tasks[`${pkg}#${task}`] ?? tasks[task])?.inputs;
}

/**
 * Predicate (a): the scanned readers equal the frozen list.
 *
 * @param input - The readers found now and the frozen list.
 * @returns The violations found.
 */
export function checkReaders({
    found,
    frozen
}: {
    readonly found: readonly string[];
    readonly frozen: readonly string[];
}): readonly TurboInputsViolation[] {
    const frozenSet = new Set(frozen);
    const foundSet = new Set(found);
    return [
        ...found
            .filter((file) => !frozenSet.has(file))
            .map((file) => ({
                predicate: 'a' as const,
                detail: `${file} reads outside its package and is not in ${DATA_FILE}. Declare what it reads in the inputs of its turbo task, then add it to "readers" and to "declared".`
            })),
        ...frozen
            .filter((file) => !foundSet.has(file))
            .map((file) => ({
                predicate: 'a' as const,
                detail: `${file} is listed in ${DATA_FILE} but no longer reads outside its package (or was deleted). Remove it from "readers".`
            }))
    ];
}

/**
 * Predicates (b) and (c): every package with a reader declares its externals, and the
 * declaration is in `turbo.json`.
 *
 * @param input - The data file, `turbo.json`, and a lookup from package directory to name.
 * @returns The violations found.
 */
export function checkDeclared({
    data,
    turbo,
    packageNameOf
}: {
    readonly data: TurboInputsData;
    readonly turbo: TurboConfig;
    readonly packageNameOf: (input: { readonly dir: string }) => string | undefined;
}): readonly TurboInputsViolation[] {
    const violations: TurboInputsViolation[] = [];
    const needed = new Map<string, string>();
    for (const file of data.readers) {
        const dir = packageDirOf({ file });
        if (dir === null) continue;
        const name = packageNameOf({ dir }) ?? dir;
        const tasks =
            taskOfReader({ file }) === 'test' ? ['test', 'test:coverage'] : ['test:integration'];
        for (const task of tasks)
            if (!needed.has(`${name}#${task}`)) needed.set(`${name}#${task}`, file);
    }
    for (const [key, file] of [...needed].sort(([a], [b]) => a.localeCompare(b))) {
        const separator = key.indexOf('#');
        const globs = data.declared[key.slice(0, separator)]?.[key.slice(separator + 1)] ?? [];
        const reason = data.emptyReasons?.[key] ?? '';
        if (globs.length === 0 && reason.trim() === '') {
            violations.push({
                predicate: 'b',
                detail: `${key} has a reader (${file}) but no "declared" globs for that task in ${DATA_FILE}. Declare them, or add an "emptyReasons" entry saying why none are needed.`
            });
        }
    }
    for (const [pkg, tasks] of Object.entries(data.declared)) {
        for (const [task, globs] of Object.entries(tasks)) {
            const inputs = effectiveInputs({ turbo, pkg, task });
            if (inputs === undefined) {
                violations.push({
                    predicate: 'c',
                    detail: `${pkg}#${task} declares externals but turbo.json has no such task.`
                });
                continue;
            }
            for (const glob of globs.filter((candidate) => !inputs.includes(candidate))) {
                violations.push({
                    predicate: 'c',
                    detail: `${pkg}#${task} must list "${glob}" in its inputs (turbo.json). A "${pkg}#${task}" entry replaces the generic "${task}" one, it does not extend it.`
                });
            }
        }
    }
    return violations;
}

/**
 * Predicates (d) and (e): every test task definition hashes the package's own files
 * and, when it adds root globs, excludes the generated paths.
 *
 * @param input - The parsed `turbo.json`.
 * @returns The violations found.
 */
export function checkTaskDefinitions({
    turbo
}: {
    readonly turbo: TurboConfig;
}): readonly TurboInputsViolation[] {
    const violations: TurboInputsViolation[] = [];
    for (const [key, definition] of Object.entries(turbo.tasks ?? {})) {
        const task = key.includes('#') ? key.slice(key.indexOf('#') + 1) : key;
        if (!(TEST_TASKS as readonly string[]).includes(task)) continue;
        const inputs = definition.inputs ?? [];
        if (!inputs.includes('$TURBO_DEFAULT$')) {
            violations.push({
                predicate: 'd',
                detail: `${key} must keep "$TURBO_DEFAULT$" in its inputs, otherwise the package's own files are not hashed.`
            });
        }
        // Predicate (i): every test task is sharded (SHARDED_TASKS === TEST_TASKS).
        for (const input of SHARD_ASSIGNMENT_INPUTS.filter((item) => !inputs.includes(item))) {
            violations.push({
                predicate: 'i',
                detail: `${key} must list "${input}": it decides which files a shard runs, so a change to it must miss the cache, or a cached shard keeps the old split and a file runs in no shard.`
            });
        }
        const addsRootGlobs = inputs.some(
            (input) => input.startsWith('$TURBO_ROOT$/') && !SHARED_TEST_INPUTS.has(input)
        );
        if (!addsRootGlobs) continue;
        for (const exclude of GENERATED_EXCLUDES.filter((item) => !inputs.includes(item))) {
            violations.push({
                predicate: 'e',
                detail: `${key} adds $TURBO_ROOT$ globs and must also list "${exclude}" (those globs do not honour .gitignore).`
            });
        }
    }
    return violations;
}

/**
 * Predicate (h): a `build` definition keeps `$TURBO_DEFAULT$`, so the package's source is
 * in the hash of every task that depends on it.
 *
 * @param input - The parsed `turbo.json` and the keys allowed to drop it, with reasons.
 * @returns The violations found.
 */
export function checkBuildInputs({
    turbo,
    exceptions
}: {
    readonly turbo: TurboConfig;
    readonly exceptions?: Readonly<Record<string, string>>;
}): readonly TurboInputsViolation[] {
    const violations: TurboInputsViolation[] = [];
    for (const [key, definition] of Object.entries(turbo.tasks ?? {})) {
        const task = key.includes('#') ? key.slice(key.indexOf('#') + 1) : key;
        if (task !== 'build') continue;
        if ((definition.inputs ?? ['$TURBO_DEFAULT$']).includes('$TURBO_DEFAULT$')) continue;
        if ((exceptions?.[key] ?? '').trim() !== '') continue;
        violations.push({
            predicate: 'h',
            detail: `${key} narrows its inputs without "$TURBO_DEFAULT$": the package's source is then in no hash that depends on it. Keep it, or list "${key}" in "buildInputExceptions" with the reason.`
        });
    }
    return violations;
}

/**
 * Predicates (f) and (g): the per-run nonce reaches the integration tasks and nothing else.
 *
 * @param input - The parsed `turbo.json`.
 * @returns The violations found.
 */
export function checkIntegrationNonce({
    turbo
}: {
    readonly turbo: TurboConfig;
}): readonly TurboInputsViolation[] {
    const violations: TurboInputsViolation[] = [];
    for (const where of ['globalEnv', 'globalPassThroughEnv'] as const) {
        if ((turbo[where] ?? []).includes(NONCE_ENV)) {
            violations.push({
                predicate: 'g',
                detail: `${where} must not list ${NONCE_ENV}: it would change every #build hash.`
            });
        }
    }
    for (const [key, definition] of Object.entries(turbo.tasks ?? {})) {
        const task = key.includes('#') ? key.slice(key.indexOf('#') + 1) : key;
        const isIntegration = (INTEGRATION_TASKS as readonly string[]).includes(task);
        const listed = (definition.env ?? []).includes(NONCE_ENV);
        if (isIntegration && !listed) {
            violations.push({
                predicate: 'f',
                detail: `${key} must list ${NONCE_ENV} in its env, otherwise main and dispatch runs can replay a cached result.`
            });
        }
        const leaked = listed || (definition.passThroughEnv ?? []).includes(NONCE_ENV);
        if (!isIntegration && leaked) {
            violations.push({
                predicate: 'g',
                detail: `${key} must not list ${NONCE_ENV}: only the integration tasks may carry the nonce.`
            });
        }
    }
    return violations;
}

/**
 * Runs the guard over a tree.
 *
 * @param input - Optional repo root and scanned-file floor (injectable for tests).
 * @returns The exit code and the report text.
 */
export function run({
    root,
    minScanned
}: {
    readonly root?: string;
    readonly minScanned?: number;
} = {}): { readonly exitCode: 0 | 1; readonly output: string } {
    const repoRoot = root ?? join(import.meta.dirname, '..');
    const floor = minScanned ?? MIN_SCANNED_FILES;
    const lines = [
        '=== GUARD: turbo test inputs cover every external read of a cached test task (HOS-2802) ==='
    ];
    const files = listTestFiles({ root: repoRoot });
    if (files.length < floor) {
        lines.push(`ERROR: only ${files.length} test file(s) scanned; expected at least ${floor}.`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    const data = JSON.parse(readFileSync(join(repoRoot, DATA_FILE), 'utf8')) as TurboInputsData;
    const turbo = JSON.parse(readFileSync(join(repoRoot, 'turbo.json'), 'utf8')) as TurboConfig;
    const found = findExternalReaders({ root: repoRoot, files });
    const packageNameOf = ({ dir }: { readonly dir: string }): string | undefined => {
        try {
            const manifest = JSON.parse(
                readFileSync(join(repoRoot, dir, 'package.json'), 'utf8')
            ) as {
                readonly name?: string;
            };
            return manifest.name;
        } catch {
            return undefined;
        }
    };
    const violations = [
        ...checkReaders({ found, frozen: data.readers }),
        ...checkDeclared({ data, turbo, packageNameOf }),
        ...checkTaskDefinitions({ turbo }),
        ...checkIntegrationNonce({ turbo }),
        ...checkBuildInputs({ turbo, exceptions: data.buildInputExceptions })
    ];
    if (violations.length > 0) {
        for (const item of violations) lines.push(`FAIL (${item.predicate}) ${item.detail}`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(
        `OK: ${files.length} test file(s) scanned, ${found.length} external reader(s), all declared in turbo.json.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
