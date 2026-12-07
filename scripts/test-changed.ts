/**
 * @file test-changed.ts
 * @description HOS-2801 (F0, T-0.5). `pnpm test:changed`: runs only the tests
 * related to what this branch changed, one workspace package at a time, with a
 * small worker count. It is the local alternative to a full package suite, which
 * has frozen the developer machine before (spec HOS-2799 rule L-1).
 *
 * ## How it works
 *
 * 1. **Base.** `git merge-base HEAD origin/staging`, or `--base <ref>`. A missing
 *    `origin/staging` prints how to fetch it and exits 2.
 * 2. **Changed files.** Union of `git diff <base>...HEAD`, the staged diff and the
 *    unstaged diff, with deleted files dropped.
 * 3. **Mapping.** Each file goes to the workspace package with the longest path
 *    prefix (globs from `pnpm-workspace.yaml`). `scripts/` is a pseudo package that
 *    runs on `scripts/vitest.config.ts`. Files outside every package are printed as
 *    `unowned` and never run.
 * 4. **Run.** Per package, sequentially:
 *    `pnpm --filter <name> exec vitest related --run --maxWorkers=<w> <files>`.
 *    `<w>` is `--workers` (up to the helper cap of 3) when given. Otherwise, if
 *    `HOSPEDA_TEST_MAX_WORKERS` is set, `--maxWorkers` is omitted so the config's
 *    `resolveTestWorkers` honours that variable. Otherwise it is 2.
 * 5. **Integration** is opt-in with `--integration`: a serial extra
 *    `vitest related` on the package's integration config, always with
 *    `--maxWorkers=1` because integration suites share one Postgres.
 * 6. **`--dry`** prints the plan as JSON and runs nothing.
 * 7. **Exit code** is non-zero when any package failed; every package still runs.
 *    Exit 2 is a usage or setup error, including any failed git command.
 *
 * ## Limits
 *
 * A deleted module is not in the diff, so its importers are not tested. A change to
 * a root config (`package.json`, lockfile, `turbo.json`, `vitest.shared.config.ts`,
 * ...) can affect every package: it is printed under a loud warning, not run.
 * `scripts/client-tools` and `scripts/server-tools` are bun CLIs outside the
 * workspace: they are listed as unowned with a note.
 *
 * ## Usage
 *
 * `pnpm test:changed [--base <ref>] [--workers <1-3>] [--integration] [--dry]`
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { LOCAL_WORKER_CAP } from '../vitest.shared.config';

/** Workers per vitest process when `--workers` is not given. */
export const DEFAULT_WORKERS = 2;

/** Directories under `scripts/` that are bun CLIs with their own tests (not vitest-run here). */
export const BUN_CLI_PREFIXES = ['scripts/client-tools/', 'scripts/server-tools/'] as const;

/** Note printed when a bun CLI file changed. */
export const BUN_CLI_NOTE =
    'bun CLI (scripts/client-tools, scripts/server-tools): run its own tests with bun';

/** Root files whose change can affect every package. */
export const ROOT_CONFIG_PATTERN =
    /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|vitest\.shared\.config\.ts|tsconfig[^/]*\.json|biome\.jsonc?)$/;

/** Largest git output accepted, so a huge diff cannot silently truncate. */
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Name of the pseudo package that owns everything under `scripts/`. */
export const SCRIPTS_PACKAGE_NAME = 'scripts';

/** Vitest config of the `scripts/` pseudo package, repo-relative. */
export const SCRIPTS_VITEST_CONFIG = 'scripts/vitest.config.ts';

/** A workspace package as the planner needs it. */
export interface WorkspacePackage {
    /** `name` from its package.json (or {@link SCRIPTS_PACKAGE_NAME}). */
    readonly name: string;
    /** Repo-relative directory, `/`-separated, no trailing slash. */
    readonly dir: string;
    /** Whether the package has a vitest unit setup (its `test` script runs vitest). */
    readonly hasUnitTests: boolean;
    /** Integration config path as written in package.json (relative to the package), when `test:integration` names one. */
    readonly integrationConfig?: string | undefined;
    /** Repo-relative vitest config to pass with `--config` (the scripts pseudo package). */
    readonly vitestConfig?: string | undefined;
}

/** Output of {@link mapFilesToPackages}. */
export interface MappedFiles {
    /** Package directory to the repo-relative files it owns, in input order. */
    readonly byPackage: ReadonlyMap<string, readonly string[]>;
    /** Files that no package owns. */
    readonly unowned: readonly string[];
}

/** One command of the plan. */
export interface PlannedCommand {
    readonly kind: 'unit' | 'integration';
    readonly argv: readonly string[];
}

/** One package of the plan. */
export interface PlannedPackage {
    readonly name: string;
    readonly dir: string;
    /** Repo-relative changed files that belong to the package. */
    readonly files: readonly string[];
    readonly commands: readonly PlannedCommand[];
}

/** The whole plan, as `--dry` prints it. */
export interface Plan {
    readonly base: string;
    /** `--maxWorkers` given to unit commands, or `null` when the config decides. */
    readonly workers: number | null;
    readonly integration: boolean;
    readonly packages: readonly PlannedPackage[];
    /** Changed files that no package owns (printed, never run). */
    readonly unowned: readonly string[];
    /** Packages that own changed files but have no vitest unit setup. */
    readonly skipped: readonly string[];
    /** Unowned changed files that can affect every package. */
    readonly rootConfigChanges: readonly string[];
    /** Human notes about files that were not run. */
    readonly notes: readonly string[];
}

/** Parsed command line. */
export interface CliOptions {
    readonly base?: string | undefined;
    /** Explicit `--workers` (already capped), or `undefined` when not given. */
    readonly workers?: number | undefined;
    readonly integration: boolean;
    readonly dry: boolean;
}

const WorkersSchema = z.coerce.number().int().min(1);

/**
 * Parses the command line.
 *
 * @param input.args - Arguments after the script name
 * @returns The options, or an `error` message for a usage mistake
 */
export function parseCliArgs({
    args
}: {
    readonly args: readonly string[];
}): { readonly options: CliOptions } | { readonly error: string } {
    let base: string | undefined;
    let workers: number | undefined;
    let integration = false;
    let dry = false;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i] as string;
        if (arg === '--integration') integration = true;
        else if (arg === '--dry') dry = true;
        else if (arg === '--base' || arg === '--workers') {
            const value = args[++i];
            if (value === undefined || value.startsWith('--')) {
                return { error: `${arg} needs a value` };
            }
            if (arg === '--base') {
                if (value.startsWith('-')) return { error: '--base must be a ref, not an option' };
                base = value;
            } else {
                const parsed = WorkersSchema.safeParse(value);
                if (!parsed.success) return { error: `--workers must be an integer >= 1` };
                workers = Math.min(parsed.data, LOCAL_WORKER_CAP);
            }
        } else return { error: `unknown argument: ${arg}` };
    }
    return { options: { base, workers, integration, dry } };
}

/**
 * Decides the `--maxWorkers` for unit commands.
 *
 * @param input.explicit - `--workers`, already capped, if the user passed it
 * @param input.env - Process environment
 * @returns The number, or `null` when `HOSPEDA_TEST_MAX_WORKERS` is set and the
 *   config's `resolveTestWorkers` must decide
 */
export function resolveWorkers({
    explicit,
    env
}: {
    readonly explicit?: number | undefined;
    readonly env: Readonly<Record<string, string | undefined>>;
}): number | null {
    if (explicit !== undefined) return explicit;
    if ((env.HOSPEDA_TEST_MAX_WORKERS ?? '').trim() !== '') return null;
    return DEFAULT_WORKERS;
}

/**
 * Extracts the `packages:` globs of a `pnpm-workspace.yaml`. Negated globs
 * (`!...`) are dropped. Only the simple `- "glob"` list form is understood.
 *
 * @param input.text - File contents
 * @returns Globs in file order
 */
export function parseWorkspaceGlobs({ text }: { readonly text: string }): readonly string[] {
    const globs: string[] = [];
    let inPackages = false;
    for (const line of text.split('\n')) {
        if (/^packages:\s*$/.test(line)) {
            inPackages = true;
            continue;
        }
        if (!inPackages) continue;
        const item = /^\s+-\s+["']?([^"'#\s]+)["']?\s*(#.*)?$/.exec(line);
        if (item) {
            if (!(item[1] as string).startsWith('!')) globs.push(item[1] as string);
        } else if (/^\S/.test(line)) break;
    }
    return globs;
}

/**
 * Maps repo-relative files to the package with the longest matching directory
 * prefix.
 *
 * @param input.files - Repo-relative, `/`-separated file paths
 * @param input.packages - Candidate packages
 * @returns Files grouped by package directory, plus the unowned ones
 */
export function mapFilesToPackages({
    files,
    packages
}: {
    readonly files: readonly string[];
    readonly packages: readonly Pick<WorkspacePackage, 'dir'>[];
}): MappedFiles {
    const dirs = packages.map((p) => p.dir).sort((a, b) => b.length - a.length);
    const byPackage = new Map<string, string[]>();
    const unowned: string[] = [];
    for (const file of files) {
        if (BUN_CLI_PREFIXES.some((prefix) => file.startsWith(prefix))) {
            unowned.push(file);
            continue;
        }
        const owner = dirs.find((dir) => file.startsWith(`${dir}/`));
        if (owner === undefined) unowned.push(file);
        else byPackage.set(owner, [...(byPackage.get(owner) ?? []), file]);
    }
    return { byPackage, unowned };
}

/**
 * Builds the run plan from the mapped files. Pure: nothing is executed.
 *
 * @param input.mapped - Result of {@link mapFilesToPackages}
 * @param input.packages - The same packages that were mapped
 * @param input.base - Resolved base ref (echoed into the plan)
 * @param input.workers - `--maxWorkers` for unit commands, `null` to leave it to the config
 * @param input.integration - Whether to add the integration command
 * @param input.root - Absolute repo root, used to absolutize file arguments
 * @returns The plan; packages are ordered by directory
 */
export function buildPlan({
    mapped,
    packages,
    base,
    workers,
    integration,
    root
}: {
    readonly mapped: MappedFiles;
    readonly packages: readonly WorkspacePackage[];
    readonly base: string;
    readonly workers: number | null;
    readonly integration: boolean;
    readonly root: string;
}): Plan {
    const planned: PlannedPackage[] = [];
    const skipped: string[] = [];
    const dirs = [...mapped.byPackage.keys()].sort();
    for (const dir of dirs) {
        const pkg = packages.find((p) => p.dir === dir);
        if (!pkg) continue;
        const files = mapped.byPackage.get(dir) ?? [];
        if (!pkg.hasUnitTests) {
            skipped.push(pkg.name);
            continue;
        }
        const absFiles = files.map((f) => join(root, f));
        const common = ['vitest', 'related', '--run', '--passWithNoTests'];
        const unitWorkers = workers === null ? [] : [`--maxWorkers=${workers}`];
        const prefix =
            pkg.name === SCRIPTS_PACKAGE_NAME
                ? ['pnpm', 'exec']
                : ['pnpm', '--filter', pkg.name, 'exec'];
        const commands: PlannedCommand[] = [
            {
                kind: 'unit',
                argv: [
                    ...prefix,
                    ...common,
                    ...unitWorkers,
                    ...(pkg.vitestConfig ? ['--config', pkg.vitestConfig] : []),
                    ...absFiles
                ]
            }
        ];
        if (integration && pkg.integrationConfig) {
            commands.push({
                kind: 'integration',
                argv: [
                    ...prefix,
                    ...common,
                    '--maxWorkers=1',
                    '--config',
                    pkg.integrationConfig,
                    ...absFiles
                ]
            });
        }
        planned.push({ name: pkg.name, dir, files, commands });
    }
    return {
        base,
        workers,
        integration,
        packages: planned,
        unowned: mapped.unowned,
        skipped,
        rootConfigChanges: mapped.unowned.filter((f) => ROOT_CONFIG_PATTERN.test(f)),
        notes: mapped.unowned.some((f) => BUN_CLI_PREFIXES.some((p) => f.startsWith(p)))
            ? [BUN_CLI_NOTE]
            : []
    };
}

const PackageJsonSchema = z.object({
    name: z.string(),
    scripts: z.record(z.string(), z.string()).optional()
});

/**
 * Reads the workspace packages named by the globs. Only `dir/*` and literal
 * directory globs are supported, which is all `pnpm-workspace.yaml` uses.
 *
 * @param input.root - Absolute repo root
 * @returns Packages plus the `scripts/` pseudo package
 */
export function discoverPackages({ root }: { readonly root: string }): readonly WorkspacePackage[] {
    const globs = parseWorkspaceGlobs({
        text: readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
    });
    const dirs: string[] = [];
    for (const glob of globs) {
        if (glob.endsWith('/*')) {
            const parent = glob.slice(0, -2);
            const abs = join(root, parent);
            if (!existsSync(abs)) continue;
            for (const entry of readdirSync(abs, { withFileTypes: true })) {
                if (entry.isDirectory()) dirs.push(`${parent}/${entry.name}`);
            }
        } else dirs.push(glob);
    }
    const packages: WorkspacePackage[] = [];
    for (const dir of dirs) {
        const file = join(root, dir, 'package.json');
        if (!existsSync(file)) continue;
        const parsed = PackageJsonSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
        if (!parsed.success) continue;
        const scripts = parsed.data.scripts ?? {};
        const integrationConfig = /--config\s+(\S+)/.exec(scripts['test:integration'] ?? '')?.[1];
        packages.push({
            name: parsed.data.name,
            dir,
            hasUnitTests: /\bvitest\b/.test(scripts.test ?? ''),
            integrationConfig
        });
    }
    packages.push({
        name: SCRIPTS_PACKAGE_NAME,
        dir: 'scripts',
        hasUnitTests: true,
        vitestConfig: SCRIPTS_VITEST_CONFIG
    });
    return packages;
}

/** Result of one git invocation. */
export interface GitResult {
    readonly ok: boolean;
    readonly stdout: string;
    readonly stderr: string;
}

/**
 * Runs git. A non-zero exit, a spawn error or an output over {@link GIT_MAX_BUFFER}
 * all give `ok: false`, so the caller can never mistake a failure for "no files".
 */
export function git({
    args,
    cwd
}: {
    readonly args: readonly string[];
    readonly cwd: string;
}): GitResult {
    const r = spawnSync('git', [...args], { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER });
    if (r.error) return { ok: false, stdout: '', stderr: r.error.message };
    return { ok: r.status === 0, stdout: r.stdout, stderr: r.stderr };
}

/** A git command that must succeed failed. */
export class GitCommandError extends Error {
    constructor(args: readonly string[], stderr: string) {
        super(`git ${args.join(' ')} failed: ${stderr.trim() || 'no output'}`);
        this.name = 'GitCommandError';
    }
}

/** Runs git and returns stdout, throwing {@link GitCommandError} on failure. */
function gitOrThrow({
    args,
    cwd
}: {
    readonly args: readonly string[];
    readonly cwd: string;
}): string {
    const r = git({ args, cwd });
    if (!r.ok) throw new GitCommandError(args, r.stderr);
    return r.stdout;
}

/**
 * Lists the changed files: committed since the base, staged and unstaged, with
 * deleted files dropped. Names are read NUL-separated so non-ASCII paths are not
 * quoted.
 *
 * @param input.base - A resolved commit (not user text)
 * @param input.root - Repo root
 * @returns Sorted unique repo-relative paths
 * @throws GitCommandError when any diff fails
 */
export function listChangedFiles({
    base,
    root
}: {
    readonly base: string;
    readonly root: string;
}): readonly string[] {
    const flags = ['diff', '--name-only', '-z', '--diff-filter=d'];
    const outputs = [
        gitOrThrow({ args: [...flags, `${base}...HEAD`], cwd: root }),
        gitOrThrow({ args: [...flags, '--cached'], cwd: root }),
        gitOrThrow({ args: flags, cwd: root })
    ];
    const all = outputs.flatMap((o) => o.split('\0'));
    return [...new Set(all.filter((f) => f !== ''))].sort();
}

/**
 * Resolves the base commit: `--base <ref>` verified as a commit, or the merge-base
 * with `origin/staging`.
 *
 * @throws Error with a message that says how to fix it
 */
export function resolveBase({
    base,
    root
}: {
    readonly base: string | undefined;
    readonly root: string;
}): string {
    if (base !== undefined) {
        return gitOrThrow({
            args: ['rev-parse', '--verify', `${base}^{commit}`],
            cwd: root
        }).trim();
    }
    const staging = git({
        args: ['rev-parse', '--verify', '--quiet', 'origin/staging^{commit}'],
        cwd: root
    });
    if (!staging.ok) {
        throw new Error(
            'origin/staging not found. Run `git fetch origin staging` and retry, or pass --base <ref>.'
        );
    }
    return gitOrThrow({ args: ['merge-base', 'HEAD', 'origin/staging'], cwd: root }).trim();
}

/** Runs one planned command and returns its exit status (`null` on a spawn failure). */
export type CommandRunner = (input: {
    readonly argv: readonly string[];
    readonly cwd: string;
}) => number | null;

const spawnRunner: CommandRunner = ({ argv, cwd }) => {
    const [cmd, ...cmdArgs] = argv as [string, ...string[]];
    return spawnSync(cmd, cmdArgs, { cwd, stdio: 'inherit' }).status;
};

/**
 * Entry point.
 *
 * @param input.args - Arguments after the script name
 * @param input.root - Repo root (defaults to the parent of `scripts/`)
 * @returns The process exit code: 0 ok, 1 a package failed, 2 usage or setup error
 */
export function run({
    args,
    root = resolve(import.meta.dirname, '..'),
    env = process.env,
    runCommand = spawnRunner
}: {
    readonly args: readonly string[];
    readonly root?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Injectable for tests; defaults to spawning the command with inherited stdio. */
    readonly runCommand?: CommandRunner;
}): number {
    const parsed = parseCliArgs({ args });
    if ('error' in parsed) {
        console.error(`test-changed: ${parsed.error}`);
        console.error(
            'usage: pnpm test:changed [--base <ref>] [--workers <1-3>] [--integration] [--dry]'
        );
        return 2;
    }
    const { options } = parsed;

    let base: string;
    let files: readonly string[];
    try {
        base = resolveBase({ base: options.base, root });
        files = listChangedFiles({ base, root });
    } catch (error) {
        console.error(`test-changed: ${error instanceof Error ? error.message : String(error)}`);
        return 2;
    }

    const packages = discoverPackages({ root });
    const plan = buildPlan({
        mapped: mapFilesToPackages({ files, packages }),
        packages,
        base,
        workers: resolveWorkers({ explicit: options.workers, env }),
        integration: options.integration,
        root
    });

    if (options.dry) {
        console.log(JSON.stringify(plan, null, 2));
        return 0;
    }

    if (plan.rootConfigChanges.length > 0) {
        console.warn(
            `\n!!! test-changed: ROOT CONFIG CHANGED (${plan.rootConfigChanges.join(', ')}).\n!!! This can affect every package and test:changed does NOT cover it. Let CI run the full suites.\n`
        );
    }
    for (const note of plan.notes) console.log(`test-changed: ${note}`);
    if (plan.unowned.length > 0) {
        console.log(`test-changed: not run (no owning package):\n  ${plan.unowned.join('\n  ')}`);
    }
    if (plan.skipped.length > 0) {
        console.log(`test-changed: no vitest unit setup: ${plan.skipped.join(', ')}`);
    }
    if (plan.packages.length === 0) {
        console.log('test-changed: nothing to run.');
        return 0;
    }

    const failed: string[] = [];
    for (const pkg of plan.packages) {
        for (const command of pkg.commands) {
            const label = `${pkg.name} (${command.kind}, ${pkg.files.length} file(s))`;
            console.log(`\n==> ${label}`);
            if (runCommand({ argv: command.argv, cwd: root }) !== 0) failed.push(label);
        }
    }
    if (failed.length > 0) {
        console.error(`\ntest-changed: FAILED:\n  ${failed.join('\n  ')}`);
        return 1;
    }
    console.log('\ntest-changed: all green.');
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exit(run({ args: process.argv.slice(2) }));
}
