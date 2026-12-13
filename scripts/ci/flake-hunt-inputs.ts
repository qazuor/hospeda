/**
 * @file flake-hunt-inputs.ts
 * @description HOS-2803 (HOS-2799 phase 2, T-2.9). Validates the request of one
 * `.github/workflows/flake-hunt.yml` run and emits the attempt matrix.
 *
 * A run is requested in one of two ways, and both go through the same validation:
 *
 * - `workflow_dispatch`: the dispatch inputs, handed over as `FH_*` env vars;
 * - `push` to a `flake-hunt/**` branch: the request file {@link REQUEST_FILE}
 *   committed on that branch (it exists because dispatch needs the workflow on the
 *   default branch). `scripts/ci/start-flake-hunt.sh` creates such a branch.
 *
 * Every value is untrusted text. The workflow never interpolates it into a shell: it
 * reaches this script through `env:` or the file, and later jobs read only the values
 * this script wrote back, which are restricted to a safe character set (no whitespace
 * inside a value, no newline, no shell metacharacter, nothing that starts with `-` and
 * could read as a vitest flag).
 *
 * ## What is checked besides the shape
 *
 * - `package` is a real workspace package.
 * - `task` is one of {@link ALLOWED_TASKS}, the package has that script, the script
 *   expands `$VITEST_ARGS` (the only way the attempt's reporter and filter flags reach
 *   vitest), and turbo passes `VITEST_ARGS` to that task in strict env mode.
 * - `test:integration` needs `with_postgres: true`, like every integration leg in CI.
 * - `shard` (`N/M`, 1 <= N <= M <= {@link MAX_SHARD_TOTAL}) reproduces one CI shard: the
 *   attempt exports `VITEST_SHARD=N/M` as ci.yml does, so the task script must expand
 *   `${VITEST_SHARD:+--shard=$VITEST_SHARD}` and turbo must pass `VITEST_SHARD`. A shard
 *   is rejected together with `files`: vitest slices AFTER the filter, so the attempt
 *   would run a slice of the filtered set, which is no CI shard at all.
 *
 * ## Usage (in the workflow)
 *
 * `tsx scripts/ci/flake-hunt-inputs.ts` with `FH_EVENT` (`push` or `workflow_dispatch`)
 * and, for a dispatch, `FH_PACKAGE`, `FH_TASK`, `FH_FILES`, `FH_REPEAT`, `FH_RETRY`,
 * `FH_SHUFFLE`, `FH_WITH_POSTGRES` and `FH_SHARD`. It appends `key=value` lines to `$GITHUB_OUTPUT`
 * (or prints them when unset) and exits 1 with one `::error::` line per problem.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { z } from 'zod';

/** Highest `repeat` accepted (spec R-F2-3: the matrix is capped at 50). */
export const MAX_REPEAT = 50;
/** Most file filters accepted in one run. */
export const MAX_FILE_FILTERS = 50;
/** The request file a push to `flake-hunt/**` must carry, relative to the repo root. */
export const REQUEST_FILE = '.github/flake-hunt.request.json';
/** The turbo test tasks a hunt may run. Coverage and watch tasks are not hunts. */
export const ALLOWED_TASKS = ['test', 'test:integration'] as const;
/** Highest shard total accepted (CI uses 5 for unit, 2 and 4 for integration legs). */
export const MAX_SHARD_TOTAL = 50;
/** How every package script consumes the shard (HOS-2802); `validate` requires it. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: the literal shell text of a package script
export const SHARD_SCRIPT_FRAGMENT = '${VITEST_SHARD:+--shard=$VITEST_SHARD}';

/** `N/M` with no leading zero and no sign. */
const SHARD_SHAPE = /^[1-9][0-9]*\/[1-9][0-9]*$/;

/** One path-like token: no leading `-`, no whitespace, no shell metacharacter. */
const SAFE_TOKEN = /^[A-Za-z0-9_./][A-Za-z0-9_./@+-]*$/;

/** One workspace package. */
export interface Workspace {
    readonly name: string;
    /** Path relative to the repository root (`apps/api`). */
    readonly dir: string;
    /** The package's `scripts`. */
    readonly scripts: Readonly<Record<string, string>>;
}

/** The `env` list of each turbo task, keyed like `turbo.json` (`test`, `pkg#test`). */
export type TurboTaskEnv = Readonly<Record<string, readonly string[] | undefined>>;

/** The raw request, exactly as given (dispatch inputs or request-file values as text). */
export interface RawFlakeHuntInputs {
    readonly package?: string;
    readonly task?: string;
    readonly files?: string;
    readonly repeat?: string;
    readonly retry?: string;
    readonly shuffle?: string;
    readonly withPostgres?: string;
    readonly shard?: string;
}

/** The validated request the later jobs consume. */
export interface FlakeHuntPlan {
    readonly package: string;
    readonly packageDir: string;
    readonly task: (typeof ALLOWED_TASKS)[number];
    /** File filters joined by single spaces, or `''` for no filter. */
    readonly files: string;
    readonly repeat: number;
    readonly retry: number;
    readonly shuffle: boolean;
    readonly withPostgres: boolean;
    /** `N/M` for the attempt's `VITEST_SHARD`, or `''` for the whole suite. */
    readonly shard: string;
    /** `{"attempt":[1,...,repeat]}`, the value for `strategy.matrix`. */
    readonly matrix: string;
}

/** Result of {@link validateFlakeHuntInputs} and {@link parseRequestFile}. */
export type Result<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly errors: readonly string[] };

const integerText = z.string().trim().regex(/^\d+$/, 'must be a non-negative integer');
const booleanText = z.enum(['true', 'false']);

/** Validates `task` against the allowlist, the package script and turbo's env list. */
function taskErrors({
    task,
    workspace,
    turboTaskEnv
}: {
    readonly task: string;
    readonly workspace: Workspace | undefined;
    readonly turboTaskEnv: TurboTaskEnv;
}): readonly string[] {
    if (!(ALLOWED_TASKS as readonly string[]).includes(task)) {
        return [`task ${JSON.stringify(task)} must be one of ${ALLOWED_TASKS.join(', ')}`];
    }
    if (!workspace) return [];
    const script = workspace.scripts[task];
    if (script === undefined) return [`${workspace.name} has no "${task}" script`];
    const errors: string[] = [];
    if (!script.includes('$VITEST_ARGS')) {
        errors.push(
            `${workspace.name}'s "${task}" script does not expand $VITEST_ARGS, so the attempt's reporter and filter flags would never reach vitest`
        );
    }
    const env = turboTaskEnv[`${workspace.name}#${task}`] ?? turboTaskEnv[task];
    if (!env?.includes('VITEST_ARGS')) {
        errors.push(
            `turbo.json does not list VITEST_ARGS in the env of ${workspace.name}#${task}; strict env mode would drop it`
        );
    }
    return errors;
}

/** Validates `shard` and that the package's task consumes `VITEST_SHARD` as CI does. */
function shardErrors({
    shard,
    hasFiles,
    task,
    workspace,
    turboTaskEnv
}: {
    readonly shard: string;
    readonly hasFiles: boolean;
    readonly task: string;
    readonly workspace: Workspace | undefined;
    readonly turboTaskEnv: TurboTaskEnv;
}): readonly string[] {
    if (shard === '') return [];
    if (!SHARD_SHAPE.test(shard)) {
        return [`shard ${JSON.stringify(shard)} must look like N/M (for example 2/5)`];
    }
    const [index, total] = shard.split('/').map(Number) as [number, number];
    const errors: string[] = [];
    if (total > MAX_SHARD_TOTAL)
        errors.push(`shard total ${total} must be at most ${MAX_SHARD_TOTAL}`);
    if (index > total) errors.push(`shard ${shard}: the index must not exceed the total`);
    if (hasFiles) {
        errors.push(
            'shard and files cannot be combined: vitest applies the shard after the filter, so the attempt would run a slice of the filtered files, which is not the CI shard. Use one or the other'
        );
    }
    const script = workspace?.scripts[task];
    if (workspace && script !== undefined && !script.includes(SHARD_SCRIPT_FRAGMENT)) {
        errors.push(
            `${workspace.name}'s "${task}" script does not expand ${SHARD_SCRIPT_FRAGMENT}, so the shard would never reach vitest`
        );
    }
    const env = workspace
        ? (turboTaskEnv[`${workspace.name}#${task}`] ?? turboTaskEnv[task])
        : undefined;
    if (workspace && script !== undefined && !env?.includes('VITEST_SHARD')) {
        errors.push(
            `turbo.json does not list VITEST_SHARD in the env of ${workspace.name}#${task}; strict env mode would drop it`
        );
    }
    return errors;
}

/**
 * Validates a request against the real workspace list and turbo task env.
 *
 * @param input.raw - The raw request
 * @param input.workspaces - Every workspace package (the root package excluded)
 * @param input.turboTaskEnv - The `env` list of every turbo task
 * @returns The plan, or every error found (all fields are checked, not just the first)
 */
export function validateFlakeHuntInputs({
    raw,
    workspaces,
    turboTaskEnv
}: {
    readonly raw: RawFlakeHuntInputs;
    readonly workspaces: readonly Workspace[];
    readonly turboTaskEnv: TurboTaskEnv;
}): Result<FlakeHuntPlan> {
    const errors: string[] = [];

    const packageName = (raw.package ?? '').trim();
    const workspace = workspaces.find((item) => item.name === packageName);
    if (!workspace) {
        errors.push(
            `package ${JSON.stringify(packageName)} is not a workspace package. Known: ${workspaces
                .map((item) => item.name)
                .sort()
                .join(', ')}`
        );
    }

    const task = (raw.task ?? 'test').trim() || 'test';
    errors.push(...taskErrors({ task, workspace, turboTaskEnv }));

    const fileTokens = (raw.files ?? '').trim().split(/\s+/).filter(Boolean);
    if (fileTokens.length > MAX_FILE_FILTERS) {
        errors.push(`files has ${fileTokens.length} filters; at most ${MAX_FILE_FILTERS}`);
    }
    for (const token of fileTokens) {
        if (!SAFE_TOKEN.test(token)) {
            errors.push(
                `file filter ${JSON.stringify(token)} must not start with "-" and may hold only letters, digits and . _ / @ + -`
            );
        }
    }

    const shard = (raw.shard ?? '').trim();
    errors.push(
        ...shardErrors({ shard, hasFiles: fileTokens.length > 0, task, workspace, turboTaskEnv })
    );

    const repeat = integerText.safeParse(raw.repeat ?? '20');
    const repeatValue = repeat.success ? Number(repeat.data) : Number.NaN;
    if (!repeat.success || repeatValue < 1 || repeatValue > MAX_REPEAT) {
        errors.push(
            `repeat ${JSON.stringify(raw.repeat)} must be an integer from 1 to ${MAX_REPEAT}`
        );
    }

    const retry = integerText.safeParse(raw.retry ?? '0');
    if (!retry.success) {
        errors.push(`retry ${JSON.stringify(raw.retry)} must be a non-negative integer`);
    }

    const shuffle = booleanText.safeParse((raw.shuffle ?? 'false').trim());
    if (!shuffle.success) {
        errors.push(`shuffle ${JSON.stringify(raw.shuffle)} must be true or false`);
    }
    const withPostgres = booleanText.safeParse((raw.withPostgres ?? 'false').trim());
    if (!withPostgres.success) {
        errors.push(`with_postgres ${JSON.stringify(raw.withPostgres)} must be true or false`);
    }
    if (task === 'test:integration' && withPostgres.success && withPostgres.data === 'false') {
        errors.push(
            'task test:integration needs with_postgres: true (every CI integration leg runs with Postgres)'
        );
    }

    if (
        errors.length > 0 ||
        !workspace ||
        !retry.success ||
        !shuffle.success ||
        !withPostgres.success
    ) {
        return { ok: false, errors };
    }
    const attempts = Array.from({ length: repeatValue }, (_, index) => index + 1);
    return {
        ok: true,
        value: {
            package: workspace.name,
            packageDir: workspace.dir,
            task: task as FlakeHuntPlan['task'],
            files: fileTokens.join(' '),
            repeat: repeatValue,
            retry: Number(retry.data),
            shuffle: shuffle.data === 'true',
            withPostgres: withPostgres.data === 'true',
            shard,
            matrix: JSON.stringify({ attempt: attempts })
        }
    };
}

/** A JSON number or its text; a JSON boolean or its text. */
const numberLike = z.union([z.number(), z.string()]);
const booleanLike = z.union([z.boolean(), z.string()]);

/** The request file shape. Unknown keys are rejected, so a typo cannot pass silently. */
export const requestFileSchema = z
    .object({
        package: z.string(),
        task: z.string().optional(),
        files: z.string().optional(),
        repeat: numberLike.optional(),
        retry: numberLike.optional(),
        shuffle: booleanLike.optional(),
        with_postgres: booleanLike.optional(),
        shard: z.string().optional()
    })
    .strict();

/**
 * Parses the request file of a push run into raw inputs (validated afterwards like a
 * dispatch).
 *
 * @param input.text - File content, or `undefined` when the file does not exist
 * @returns The raw inputs, or the reason the file is unusable
 */
export function parseRequestFile({
    text
}: {
    readonly text: string | undefined;
}): Result<RawFlakeHuntInputs> {
    if (text === undefined) {
        return {
            ok: false,
            errors: [
                `a push to flake-hunt/** needs ${REQUEST_FILE} on the branch (create the branch with scripts/ci/start-flake-hunt.sh)`
            ]
        };
    }
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch {
        return { ok: false, errors: [`${REQUEST_FILE} is not valid JSON`] };
    }
    const parsed = requestFileSchema.safeParse(json);
    if (!parsed.success) {
        return {
            ok: false,
            errors: parsed.error.issues.map(
                (issue) => `${REQUEST_FILE}: ${issue.path.join('.') || '(root)'}: ${issue.message}`
            )
        };
    }
    const asText = (value: string | number | boolean | undefined): string | undefined =>
        value === undefined ? undefined : String(value);
    return {
        ok: true,
        value: {
            package: parsed.data.package,
            task: parsed.data.task,
            files: parsed.data.files,
            repeat: asText(parsed.data.repeat),
            retry: asText(parsed.data.retry),
            shuffle: asText(parsed.data.shuffle),
            withPostgres: asText(parsed.data.with_postgres),
            shard: parsed.data.shard
        }
    };
}

const pnpmListSchema = z.array(z.object({ name: z.string().min(1), path: z.string().min(1) }));
const packageJsonSchema = z.object({ scripts: z.record(z.string(), z.string()).default({}) });
const turboJsonSchema = z.object({
    tasks: z.record(z.string(), z.object({ env: z.array(z.string()).optional() }))
});

/**
 * Lists the workspace packages with their scripts, the root package excluded.
 *
 * @param input.root - Repository root
 * @returns Name, repository-relative directory and scripts of each package
 */
export function listWorkspaces({ root }: { readonly root: string }): readonly Workspace[] {
    const output = execFileSync('pnpm', ['ls', '-r', '--depth', '-1', '--json'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024
    });
    return pnpmListSchema
        .parse(JSON.parse(output))
        .map((item) => ({ name: item.name, dir: relative(root, item.path) }))
        .filter((item) => item.dir !== '')
        .map((item) => ({
            ...item,
            scripts: packageJsonSchema.parse(
                JSON.parse(readFileSync(join(root, item.dir, 'package.json'), 'utf8'))
            ).scripts
        }));
}

/**
 * Reads the `env` list of every turbo task.
 *
 * @param input.root - Repository root
 * @returns The env list per task key
 */
export function readTurboTaskEnv({ root }: { readonly root: string }): TurboTaskEnv {
    const turbo = turboJsonSchema.parse(JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')));
    return Object.fromEntries(Object.entries(turbo.tasks).map(([key, task]) => [key, task.env]));
}

/**
 * Renders the plan as `key=value` lines for `$GITHUB_OUTPUT`. Every value is
 * single-line by construction (validated tokens joined by spaces, or JSON).
 *
 * @param input.plan - The validated plan
 * @returns The output lines
 */
export function toOutputLines({ plan }: { readonly plan: FlakeHuntPlan }): readonly string[] {
    return [
        `package=${plan.package}`,
        `package_dir=${plan.packageDir}`,
        `task=${plan.task}`,
        `files=${plan.files}`,
        `repeat=${plan.repeat}`,
        `retry=${plan.retry}`,
        `shuffle=${plan.shuffle}`,
        `with_postgres=${plan.withPostgres}`,
        `shard=${plan.shard}`,
        `matrix=${plan.matrix}`
    ];
}

/** Prints the errors as workflow annotations and exits 1. */
function fail(errors: readonly string[]): never {
    for (const error of errors) console.error(`::error title=flake-hunt request::${error}`);
    process.exit(1);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const root = resolve(import.meta.dirname, '../..');
    const { env } = process;
    let raw: RawFlakeHuntInputs;
    if (env.FH_EVENT === 'push') {
        const path = join(root, REQUEST_FILE);
        const request = parseRequestFile({
            text: existsSync(path) ? readFileSync(path, 'utf8') : undefined
        });
        if (!request.ok) fail(request.errors);
        raw = request.value;
        console.log(`Request read from ${REQUEST_FILE}`);
    } else if (env.FH_EVENT === 'workflow_dispatch') {
        raw = {
            package: env.FH_PACKAGE,
            task: env.FH_TASK,
            files: env.FH_FILES,
            repeat: env.FH_REPEAT,
            retry: env.FH_RETRY,
            shuffle: env.FH_SHUFFLE,
            withPostgres: env.FH_WITH_POSTGRES,
            shard: env.FH_SHARD
        };
    } else {
        fail([
            `unsupported event ${JSON.stringify(env.FH_EVENT)}; expected push or workflow_dispatch`
        ]);
    }
    const result = validateFlakeHuntInputs({
        raw,
        workspaces: listWorkspaces({ root }),
        turboTaskEnv: readTurboTaskEnv({ root })
    });
    if (!result.ok) fail(result.errors);
    const lines = toOutputLines({ plan: result.value });
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
    console.log(lines.join('\n'));
}
