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
 * - `declared`: per turbo package and task, the external globs the audit relied on.
 *
 * ## Predicates
 *
 * (a) The set of test files that read outside their package equals `readers`. A
 *     file is a reader when it names an fs/process API (`readFileSync`, `readdirSync`,
 *     `globSync`, `existsSync`, `execFileSync`, ...) AND has a string literal
 *     containing `../` that resolves outside its `apps/<x>` or `packages/<x>`
 *     directory. A new reader fails ("review it, declare its inputs, add it"); a
 *     listed file that no longer matches fails too, so the list only shrinks on
 *     purpose.
 * (b) Every package that has a reader has a `declared` entry.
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
 *
 * ## What it cannot see
 *
 * - A path built at run time (`join(root, name)`, a `process.cwd()`-relative read, a
 *   path assembled in a helper module). Only literals containing `../` are seen.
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
import { join, posix } from 'node:path';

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
    '!$TURBO_ROOT$/packages/i18n/src/types.ts'
];

/** The turbo-level vitest config every test task already lists; not an audited external. */
const SHARED_CONFIG_INPUT = '$TURBO_ROOT$/vitest.shared.config.ts';

/** An fs or process API a test uses to read something that is not an import. */
const READ_API =
    /\b(?:readFileSync|readdirSync|globSync|readFile|readdir|existsSync|statSync|lstatSync|opendirSync|readlinkSync|execFileSync|execSync|spawnSync|execFile|spawn)\b/;

/** A quoted literal that starts like a relative path. */
const RELATIVE_LITERAL = /['"`](\.{1,2}\/[^'"`\n]*)['"`]/g;

const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\./;
const SCRIPT_FILE = /\.(?:ts|tsx|mts|js|mjs|cjs)$/;
const FIXTURE_DIR = /(?:^|\/)(?:fixtures|__fixtures__)\//;

/** One predicate failure. */
export interface TurboInputsViolation {
    readonly predicate: 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';
    readonly detail: string;
}

/** The parsed data file. */
export interface TurboInputsData {
    readonly readers: readonly string[];
    readonly declared: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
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

/** The owning `apps/<x>` or `packages/<x>` directory of a repo-relative file, or null. */
function packageDirOf({ file }: { readonly file: string }): string | null {
    const parts = file.split('/');
    return (parts[0] === 'apps' || parts[0] === 'packages') && parts[1] !== undefined
        ? `${parts[0]}/${parts[1]}`
        : null;
}

/**
 * True when a test file reads outside its package: it names a read API and holds a
 * `../` literal that resolves outside its `apps/<x>` or `packages/<x>` directory.
 *
 * @param input - The repo-relative path and the file text.
 * @returns Whether the file is an external reader.
 */
export function readsOutsidePackage({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): boolean {
    const pkgDir = packageDirOf({ file });
    if (pkgDir === null || !READ_API.test(source)) return false;
    const fileDir = posix.dirname(file);
    for (const match of source.matchAll(RELATIVE_LITERAL)) {
        const literal = match[1] ?? '';
        if (!literal.includes('../')) continue;
        const resolved = posix.normalize(posix.join(fileDir, literal));
        if (resolved !== pkgDir && !resolved.startsWith(`${pkgDir}/`)) return true;
    }
    return false;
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
    const dirs = new Set(
        data.readers.flatMap((file) => {
            const dir = packageDirOf({ file });
            return dir === null ? [] : [dir];
        })
    );
    for (const dir of [...dirs].sort()) {
        const name = packageNameOf({ dir });
        const entry = name === undefined ? undefined : data.declared[name];
        if (name === undefined || entry === undefined || Object.keys(entry).length === 0) {
            violations.push({
                predicate: 'b',
                detail: `${dir} has test files that read outside it but no "declared" entry in ${DATA_FILE}.`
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
        const addsRootGlobs = inputs.some(
            (input) => input.startsWith('$TURBO_ROOT$/') && input !== SHARED_CONFIG_INPUT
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
        ...checkIntegrationNonce({ turbo })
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
