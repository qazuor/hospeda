/**
 * Integration database naming (spec HOS-2799 section 7.3).
 *
 * - Template: `<prefix>_tpl_<migHash8>`.
 * - Worker DB: `<prefix>_<suite>_<wt6>_<run4>_w<poolId>`.
 *
 * `<prefix>` defaults to `hospeda_it`. `<wt6>_<run4>` is the run id
 * ({@link createRunId}). Every name is validated against {@link DB_NAME_PATTERN}
 * before it reaches SQL, because database identifiers cannot be bound as
 * parameters.
 */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

/** Default namespace of every database this package creates. */
export const DEFAULT_DB_PREFIX = 'hospeda_it';

/** The only names Postgres will ever see from this package (spec F5, "Names"). */
export const DB_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

/** Suites that own worker databases (spec section 7.3). */
export const SUITES = ['api', 'db', 'sc', 'seed', 'vert'] as const;

/** A suite that owns worker databases. */
export type Suite = (typeof SUITES)[number];

/** Suffix of a template that is still being built. */
export const BUILDING_SUFFIX = '__building';

/** Highest vitest pool id accepted in a worker DB name (`w1`..`w99`). */
export const MAX_POOL_ID = 99;

/**
 * Prefix override (`HOSPEDA_TEST_DB_PREFIX`). Starts with a letter, at most 20
 * characters, so the longest name stays far below the 63-character limit.
 *
 * Safety rule: the prefix must contain `it` as a whole `_`-separated segment
 * (`hospeda_it`, `mine_it`, `hospeda_it_smoke`). Everything this package drops
 * starts with `<prefix>_`, so a prefix such as `hospeda` or `worktree` would put
 * `hospeda_dev`, `hospeda_template` or `worktree_*` databases in its namespace.
 */
export const DbPrefixSchema = z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,19}$/, 'prefix must match ^[a-z][a-z0-9_]{0,19}$')
    .refine((value) => !value.endsWith('_'), 'prefix must not end with "_"')
    .refine(
        (value) => value.split('_').includes('it'),
        'prefix must contain "it" as a whole "_"-separated segment (e.g. hospeda_it, mine_it)'
    );

/** A run id: `<wt6>_<run4>` (6 hex chars of the worktree hash, 4 base36 chars). */
export const RunIdSchema = z
    .string()
    .regex(/^[0-9a-f]{6}_[0-9a-z]{4}$/, 'runId must match ^[0-9a-f]{6}_[0-9a-z]{4}$');

/** A vitest pool id (`VITEST_POOL_ID`). */
export const PoolIdSchema = z.number().int().min(1).max(MAX_POOL_ID);

/** A Postgres connection URL. */
export const PostgresUrlSchema = z
    .string()
    .refine(
        (value) => /^postgres(?:ql)?:\/\//.test(value) && URL.canParse(value),
        'must be a postgres:// or postgresql:// URL'
    );

/**
 * Throws unless `name` matches {@link DB_NAME_PATTERN}.
 *
 * @param name - Candidate database name
 * @returns The same name, for chaining
 * @throws {Error} When the name is not a safe identifier
 */
export function assertDbName(name: string): string {
    if (!DB_NAME_PATTERN.test(name)) {
        throw new Error(`[test-db] invalid database name "${name}": must match ${DB_NAME_PATTERN}`);
    }
    return name;
}

/** Quotes an already validated database name as a SQL identifier. */
export function quoteDbName(name: string): string {
    return `"${assertDbName(name)}"`;
}

/**
 * Resolves the database prefix from an injected environment
 * (`HOSPEDA_TEST_DB_PREFIX`, spec section 7.2), falling back to `hospeda_it`.
 *
 * @param input.env - Environment to read; the caller passes it explicitly
 * @returns The validated prefix
 * @throws {Error} When the override is not a valid prefix
 */
export function resolveDbPrefix(input: {
    readonly env: Readonly<Record<string, string | undefined>>;
}): { readonly prefix: string } {
    const raw = input.env.HOSPEDA_TEST_DB_PREFIX;
    if (raw === undefined || raw === '') return { prefix: DEFAULT_DB_PREFIX };
    const parsed = DbPrefixSchema.safeParse(raw);
    if (!parsed.success) {
        throw new Error(
            `[test-db] HOSPEDA_TEST_DB_PREFIX="${raw}" is invalid: ${parsed.error.issues[0]?.message}`
        );
    }
    return { prefix: parsed.data };
}

/** Name of the template for a migration hash. */
export function templateDbName(input: { readonly prefix: string; readonly hash8: string }): string {
    if (!/^[0-9a-f]{8}$/.test(input.hash8)) {
        throw new Error(`[test-db] invalid migration hash "${input.hash8}"`);
    }
    return assertDbName(`${input.prefix}_tpl_${input.hash8}`);
}

/** Pattern that matches exactly the finished templates of a prefix. */
export function templatePattern(prefix: string): RegExp {
    return new RegExp(`^${prefix}_tpl_[0-9a-f]{8}$`);
}

/** Pattern that matches exactly the half-built templates of a prefix. */
export function buildingTemplatePattern(prefix: string): RegExp {
    return new RegExp(`^${prefix}_tpl_[0-9a-f]{8}${BUILDING_SUFFIX}$`);
}

/**
 * Pattern that matches exactly the worker databases of a prefix. Group 1 is the
 * suite, group 2 the run id. A template can never match: `tpl` is not a suite.
 */
export function workerDbPattern(prefix: string): RegExp {
    return new RegExp(`^${prefix}_(${SUITES.join('|')})_([0-9a-f]{6}_[0-9a-z]{4})_w([1-9][0-9]?)$`);
}

/** Name of one worker's database. */
export function workerDbName(input: {
    readonly prefix: string;
    readonly suite: Suite;
    readonly runId: string;
    readonly poolId: number;
}): string {
    return assertDbName(`${input.prefix}_${input.suite}_${input.runId}_w${input.poolId}`);
}

/** Returns `url` pointing at database `dbName` (credentials, host and query kept). */
export function withDatabase(input: { readonly url: string; readonly dbName: string }): string {
    const url = new URL(input.url);
    url.pathname = `/${assertDbName(input.dbName)}`;
    return url.toString();
}

/** The maintenance DB every admin statement and advisory lock goes through. */
export const MAINTENANCE_DB = 'postgres';

/** Fallback cluster when no test database URL is set (docker compose dev Postgres). */
export const LOCAL_ADMIN_URL = 'postgresql://hospeda_user:hospeda_pass@localhost:5436/postgres';

/**
 * The admin (maintenance-DB) URL of the test cluster: `HOSPEDA_TEST_DATABASE_URL`
 * pointed at `postgres`, else {@link LOCAL_ADMIN_URL}.
 *
 * `HOSPEDA_DATABASE_URL` is deliberately NOT a fallback: it names the app's own
 * database (in CI a workflow secret), and this package creates and drops
 * databases on the cluster it resolves.
 *
 * @param input.env - Environment to read; the caller passes it explicitly
 * @returns The admin URL
 * @throws {Error} When `HOSPEDA_TEST_DATABASE_URL` is set but not a postgres URL
 */
export function adminUrlFromEnv(input: {
    readonly env: Readonly<Record<string, string | undefined>>;
}): { readonly adminUrl: string } {
    const testUrl = input.env.HOSPEDA_TEST_DATABASE_URL;
    if (testUrl === undefined || testUrl === '') return { adminUrl: LOCAL_ADMIN_URL };
    const parsed = PostgresUrlSchema.safeParse(testUrl);
    if (!parsed.success) {
        throw new Error('[test-db] HOSPEDA_TEST_DATABASE_URL must be a postgres:// URL');
    }
    return { adminUrl: withDatabase({ url: parsed.data, dbName: MAINTENANCE_DB }) };
}

/**
 * Validates a database name pinned by a legacy override variable
 * (`HOSPEDA_TEST_DATABASE_NAME`, `HOSPEDA_SERVICE_TEST_DB_NAME`,
 * `HOSPEDA_SEED_INTEGRATION_DB_NAME`).
 *
 * A pinned DB is dropped and cloned like a worker DB, so it must live in this
 * package's namespace (`<prefix>_…`) and must not be a template, a half-built
 * template or another run's worker DB. A typo can therefore never drop a dev
 * database.
 *
 * @param input.prefix - Namespace in use
 * @param input.name - The pinned name
 * @returns The same name
 * @throws {Error} When the name is outside the namespace or collides with a managed name
 */
export function assertPinnableDbName(input: {
    readonly prefix: string;
    readonly name: string;
}): string {
    const { prefix, name } = input;
    assertDbName(name);
    const managed =
        name.startsWith(`${prefix}_tpl_`) ||
        workerDbPattern(prefix).test(name) ||
        buildingTemplatePattern(prefix).test(name);
    if (!name.startsWith(`${prefix}_`) || name.length <= prefix.length + 1 || managed) {
        throw new Error(
            `[test-db] pinned database name "${name}" must start with "${prefix}_" and must not be a template or worker name`
        );
    }
    return name;
}

/**
 * `adminUrl` pointed at {@link MAINTENANCE_DB}. Advisory locks are scoped to the
 * database a session is connected to, so every caller must connect to the same
 * one whatever path its URL carries.
 */
export function maintenanceUrl(adminUrl: string): string {
    return withDatabase({ url: adminUrl, dbName: MAINTENANCE_DB });
}

/** Longest base {@link runScopedDbName} accepts: keeps every name under 63 characters. */
export const MAX_SCRATCH_BASE_LENGTH = 27;

/** A short slug for {@link runScopedDbName}. */
export const ScratchBaseSchema = z
    .string()
    .regex(
        new RegExp(`^[a-z0-9_]{1,${MAX_SCRATCH_BASE_LENGTH}}$`),
        `base must match ^[a-z0-9_]{1,${MAX_SCRATCH_BASE_LENGTH}}$`
    );

/**
 * Name for an EXTRA database a test creates on its own (a scratch DB, a clone
 * used as a template): `<prefix>_<base>_<runId>`, with the run id the globalSetup
 * exported as `HOSPEDA_TEST_RUN_ID`. Two worktrees (or two runs) running the
 * same test therefore never drop each other's database.
 *
 * Such a name never matches the worker or template patterns. The test that
 * creates it drops it; if that test crashed, the suite teardown drops it too,
 * `WITH (FORCE)`, because it ends with this run's fresh, owned run id
 * (`runScopedDbPattern`, `sweepRunScopedDbs`).
 *
 * @param input.base - Slug identifying the test's database
 * @param input.env - Environment to read `HOSPEDA_TEST_RUN_ID` and the prefix from
 * @returns The namespaced name
 * @throws {Error} When the run id is missing (the globalSetup did not run) or invalid
 *
 * @example
 * ```ts
 * runScopedDbName({ base: 'hos2037_pub', env: process.env }) // "hospeda_it_hos2037_pub_3f9a1c_k2p0"
 * ```
 */
export function runScopedDbName(input: {
    readonly base: string;
    readonly env: Readonly<Record<string, string | undefined>>;
}): string {
    const base = ScratchBaseSchema.parse(input.base);
    const raw = input.env.HOSPEDA_TEST_RUN_ID;
    const runId = RunIdSchema.safeParse(raw);
    if (!runId.success) {
        throw new Error(
            `[test-db] HOSPEDA_TEST_RUN_ID="${raw ?? ''}" is missing or invalid: run the suite through its integration config, whose globalSetup mints it`
        );
    }
    const { prefix } = resolveDbPrefix({ env: input.env });
    return assertDbName(`${prefix}_${base}_${runId.data}`);
}

/**
 * Pattern that matches exactly the run-scoped databases of one run:
 * `^<prefix>_<base>_<runId>$`. It can never match a worker DB (those end in
 * `_w<n>`), another run's databases (the run id is anchored at the end) or a
 * template (`<prefix>_tpl_…` is excluded explicitly).
 *
 * @param input.prefix - Namespace in use
 * @param input.runId - This run's id
 * @returns The pattern
 */
export function runScopedDbPattern(input: {
    readonly prefix: string;
    readonly runId: string;
}): RegExp {
    const prefix = DbPrefixSchema.parse(input.prefix);
    const runId = RunIdSchema.parse(input.runId);
    return new RegExp(`^${prefix}_(?!tpl_)[a-z0-9_]{1,${MAX_SCRATCH_BASE_LENGTH}}_${runId}$`);
}

/**
 * Creates a run id `<wt6>_<run4>`: the first 6 hex characters of
 * sha1(worktree root) and 4 random base36 characters (spec section 7.3).
 *
 * @param input.worktreeRoot - Output of `git rev-parse --show-toplevel`
 * @param input.random - Byte source, injectable for tests
 * @returns The run id
 *
 * @example
 * ```ts
 * createRunId({ worktreeRoot: '/home/me/hospeda' }).runId // "3f9a1c_k2p0"
 * ```
 */
export function createRunId(input: {
    readonly worktreeRoot: string;
    readonly random?: (size: number) => Uint8Array;
}): { readonly runId: string } {
    const worktreeRoot = z.string().min(1).parse(input.worktreeRoot);
    const random = input.random ?? ((size: number) => randomBytes(size));
    const wt6 = createHash('sha1').update(worktreeRoot).digest('hex').slice(0, 6);
    const run4 = Array.from(random(4), (byte) => (byte % 36).toString(36)).join('');
    return { runId: RunIdSchema.parse(`${wt6}_${run4}`) };
}
