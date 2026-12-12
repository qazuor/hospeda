/**
 * Per-worker databases: cloned from the template, dropped by the run that made
 * them, and swept when another run left them behind.
 */
import { z } from 'zod';
import {
    assertPinnableDbName,
    DbPrefixSchema,
    DEFAULT_DB_PREFIX,
    maintenanceUrl,
    PoolIdSchema,
    PostgresUrlSchema,
    quoteDbName,
    RunIdSchema,
    runScopedDbPattern,
    SUITES,
    type Suite,
    templatePattern,
    withDatabase,
    workerDbName,
    workerDbPattern
} from './names';
import {
    createPgClient,
    listDatabases,
    parseCreationMarker,
    SQLSTATE_DUPLICATE_DATABASE,
    SQLSTATE_INVALID_CATALOG_NAME,
    SQLSTATE_OBJECT_IN_USE,
    type SqlClientFactory,
    SqlClientFactorySchema,
    serverNow,
    sqlStateOf,
    withClient,
    writeCreationMarker
} from './sql-client';

/** Attempts at `CREATE DATABASE … TEMPLATE` while the template reports `object_in_use`. */
export const CLONE_ATTEMPTS = 5;
/** Default age after which another run's worker DB is stale. */
export const DEFAULT_STALE_HOURS = 6;
/** Smallest accepted `staleHours`: below it a slow but live run could be swept. */
export const MIN_STALE_HOURS = 1;

const CloneWorkerDbInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    templateName: z.string(),
    suite: z.enum(SUITES),
    runId: RunIdSchema,
    poolId: PoolIdSchema,
    prefix: DbPrefixSchema.optional(),
    dbName: z.string().optional(),
    clientFactory: SqlClientFactorySchema.optional(),
    sleep: z
        .custom<(ms: number) => Promise<void>>((value) => typeof value === 'function')
        .optional()
});

/** Input for {@link cloneWorkerDb}. */
export interface CloneWorkerDbInput {
    /** Any URL of the cluster; admin statements always go through `postgres`. */
    readonly adminUrl: string;
    /** Name returned by `ensureTemplate`. */
    readonly templateName: string;
    /** Suite that owns the worker DB. */
    readonly suite: Suite;
    /**
     * `HOSPEDA_TEST_RUN_ID` (`<wt6>_<run4>`). Callers (T-5.2) must generate a
     * FRESH run id for every run (`createRunId`): the run id is what scopes the
     * teardown drop, and reusing one makes two runs share and drop each other's DBs.
     */
    readonly runId: string;
    /** `VITEST_POOL_ID` (1..99). */
    readonly poolId: number;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /**
     * DEPRECATED legacy pin: use this name instead of the derived worker name.
     * Valid only with one worker (the caller enforces it). Must pass
     * `assertPinnableDbName`, so it stays inside the namespace.
     */
    readonly dbName?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: delay between clone attempts. */
    readonly sleep?: (ms: number) => Promise<void>;
}

/** Output of {@link cloneWorkerDb}. */
export interface CloneWorkerDbOutput {
    /** `<prefix>_<suite>_<runId>_w<poolId>`. */
    readonly dbName: string;
    /** `adminUrl` pointing at the worker DB. */
    readonly url: string;
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

/**
 * Clones the template into this worker's DB and returns its URL.
 *
 * Idempotent per name: vitest runs the setup file once per test file in the
 * same worker, so an existing worker DB is reused when its marker says it was
 * cloned from the same template. An existing DB cloned from ANOTHER template
 * throws (the run id was reused). An existing DB without a marker is a clone
 * that crashed before its comment; it is dropped and cloned again. A concurrent
 * creator losing the race (`42P04`) is treated as success.
 *
 * The marker (`COMMENT ON DATABASE`, server time + template name) is what lets
 * {@link sweepWorkerDbs} tell a DB's age.
 *
 * @param input - {@link CloneWorkerDbInput}
 * @returns {@link CloneWorkerDbOutput}
 * @throws {Error} On invalid input, a missing (or pruned) template, a worker DB
 *   cloned from another template, or a template still in use after
 *   {@link CLONE_ATTEMPTS} attempts
 */
export async function cloneWorkerDb(input: CloneWorkerDbInput): Promise<CloneWorkerDbOutput> {
    const parsed = CloneWorkerDbInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const { templateName } = parsed;
    if (!templatePattern(prefix).test(templateName)) {
        throw new Error(
            `[test-db] "${templateName}" is not a template name for prefix "${prefix}"`
        );
    }
    const dbName =
        parsed.dbName === undefined
            ? workerDbName({
                  prefix,
                  suite: parsed.suite,
                  runId: parsed.runId,
                  poolId: parsed.poolId
              })
            : assertPinnableDbName({ prefix, name: parsed.dbName });
    const url = withDatabase({ url: parsed.adminUrl, dbName });
    const sleep = parsed.sleep ?? defaultSleep;
    const quoted = quoteDbName(dbName);
    const createSql = `CREATE DATABASE ${quoted} TEMPLATE ${quoteDbName(templateName)}`;

    await withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: maintenanceUrl(parsed.adminUrl),
        work: async (client) => {
            const existing = (await listDatabases(client, dbName)).find((db) => db.name === dbName);
            if (existing !== undefined) {
                const marker = parseCreationMarker(existing.comment);
                if (marker?.template === templateName) return;
                if (marker !== null) {
                    throw new Error(
                        `[test-db] ${dbName} already exists, cloned from ${marker.template ?? '(none)'} instead of ${templateName}: was the run id reused? Generate a fresh one per run.`
                    );
                }
                if (parsed.dbName !== undefined) {
                    // A pinned name is chosen by a person, not derived: an unmarked DB
                    // under it was not made by this package, so it is never dropped.
                    throw new Error(unmarkedPinnedMessage(dbName));
                }
                // Our derived name, no marker: a clone that crashed before its comment.
                await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
            }
            for (let attempt = 1; ; attempt++) {
                try {
                    await client.query(createSql);
                    break;
                } catch (error) {
                    const state = sqlStateOf(error);
                    if (state === SQLSTATE_DUPLICATE_DATABASE) return;
                    if (state === SQLSTATE_INVALID_CATALOG_NAME) {
                        throw new Error(
                            `[test-db] template ${templateName} does not exist (never built, or pruned by test:db:prune-templates); run ensureTemplate first`,
                            { cause: error }
                        );
                    }
                    if (state !== SQLSTATE_OBJECT_IN_USE || attempt >= CLONE_ATTEMPTS) throw error;
                    await sleep(250 * attempt);
                }
            }
            await writeCreationMarker(client, quoted, templateName);
        }
    });
    return { dbName, url };
}

const SweepWorkerDbsInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    runId: RunIdSchema.optional(),
    suite: z.enum(SUITES).optional(),
    staleHours: z
        .number()
        .min(MIN_STALE_HOURS)
        .max(24 * 365)
        .optional(),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link sweepWorkerDbs}. */
export interface SweepWorkerDbsInput {
    /** Any URL of the cluster; admin statements always go through `postgres`. */
    readonly adminUrl: string;
    /** This run's id: its worker DBs are dropped. */
    readonly runId?: string;
    /** Narrows the own-run drop to one suite's worker DBs. */
    readonly suite?: Suite;
    /** Age after which another run's worker DB is stale. Default 6, minimum 1. */
    readonly staleHours?: number;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link sweepWorkerDbs}. */
export interface SweepWorkerDbsOutput {
    /** Databases dropped, sorted. */
    readonly dropped: readonly string[];
}

/**
 * Drops this run's worker DBs, then the stale worker DBs of other runs.
 *
 * Selection, all conditions required:
 * - the name matches the worker pattern exactly
 *   (`<prefix>_<api|db|sc|seed|vert>_<wt6>_<run4>_w<n>`), so a template or any
 *   database outside the namespace never matches;
 * - this run's DBs: the run id matches (and the suite, when given). They are
 *   dropped `WITH (FORCE)`: the run is over and they are its own;
 * - another run's DB: it carries this package's creation marker, the marker is
 *   older than `staleHours` by the SERVER clock, and it has no connections. It
 *   is dropped without FORCE, so a connection that appears meanwhile makes the
 *   drop fail, and that DB is skipped. An unmarked DB is never stale.
 *
 * One failing drop does not stop the sweep: every selected DB is attempted, and
 * the failures are thrown together at the end as one `AggregateError`.
 *
 * @param input - {@link SweepWorkerDbsInput}
 * @returns {@link SweepWorkerDbsOutput}
 * @throws {AggregateError} When at least one selected drop failed
 */
export async function sweepWorkerDbs(input: SweepWorkerDbsInput): Promise<SweepWorkerDbsOutput> {
    const parsed = SweepWorkerDbsInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const staleMs = (parsed.staleHours ?? DEFAULT_STALE_HOURS) * 3_600_000;
    const pattern = workerDbPattern(prefix);

    const { dropped, failures } = await withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: maintenanceUrl(parsed.adminUrl),
        work: async (client) => {
            const nowMs = (await serverNow(client)).getTime();
            const names: string[] = [];
            const errors: { readonly name: string; readonly error: unknown }[] = [];
            for (const db of await listDatabases(client, `${prefix}_`)) {
                const match = pattern.exec(db.name);
                if (match === null) continue;
                const quoted = quoteDbName(db.name);

                const ownRun =
                    parsed.runId !== undefined &&
                    match[2] === parsed.runId &&
                    (parsed.suite === undefined || match[1] === parsed.suite);
                if (ownRun) {
                    try {
                        await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
                        names.push(db.name);
                    } catch (error) {
                        errors.push({ name: db.name, error });
                    }
                    continue;
                }
                if (parsed.runId !== undefined && match[2] === parsed.runId) continue;

                const marker = parseCreationMarker(db.comment);
                if (marker === null || nowMs - marker.createdAt.getTime() <= staleMs) continue;
                if (db.connections > 0) continue;
                try {
                    await client.query(`DROP DATABASE IF EXISTS ${quoted}`);
                    names.push(db.name);
                } catch (error) {
                    if (sqlStateOf(error) !== SQLSTATE_OBJECT_IN_USE) {
                        errors.push({ name: db.name, error });
                    }
                }
            }
            return { dropped: names, failures: errors };
        }
    });
    if (failures.length > 0) {
        throw new AggregateError(
            failures.map((failure) => failure.error),
            `[test-db] sweep could not drop ${failures.map((f) => f.name).join(', ')} (dropped: ${dropped.join(', ') || 'none'})`
        );
    }
    return { dropped: [...dropped].sort() };
}

/** Error text for a pinned name held by a database this package did not create. */
function unmarkedPinnedMessage(dbName: string): string {
    return `[test-db] refusing to drop "${dbName}": it exists but carries no @repo/test-db creation marker, so this package did not create it. Drop it yourself if it is disposable, or unset the legacy name override.`;
}

const DropPinnedDbInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    dbName: z.string(),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link dropPinnedDb}. */
export interface DropPinnedDbInput {
    /** Any URL of the cluster; admin statements always go through `postgres`. */
    readonly adminUrl: string;
    /** The name pinned by a legacy override variable. */
    readonly dbName: string;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link dropPinnedDb}. */
export interface DropPinnedDbOutput {
    /** Whether the database existed and was dropped. */
    readonly dropped: boolean;
}

/**
 * Drops a database pinned by a legacy override variable, `WITH (FORCE)`.
 *
 * {@link sweepWorkerDbs} never matches a pinned name (it is not a worker name),
 * so the suite drops it before the run (a fresh DB every run, as the legacy
 * setups did) and after it. The name must pass `assertPinnableDbName`, and an
 * existing DB under it must carry this package's creation marker: one without it
 * was not created here (for example by the pre-template setups) and is refused.
 *
 * @param input - {@link DropPinnedDbInput}
 * @returns {@link DropPinnedDbOutput}
 * @throws {Error} On a name outside the namespace, an unmarked existing DB, or
 *   when the drop fails
 */
export async function dropPinnedDb(input: DropPinnedDbInput): Promise<DropPinnedDbOutput> {
    const parsed = DropPinnedDbInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const dbName = assertPinnableDbName({ prefix, name: parsed.dbName });
    return withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: maintenanceUrl(parsed.adminUrl),
        work: async (client) => {
            const existing = (await listDatabases(client, dbName)).find((db) => db.name === dbName);
            if (existing === undefined) return { dropped: false };
            if (parseCreationMarker(existing.comment) === null) {
                throw new Error(unmarkedPinnedMessage(dbName));
            }
            await client.query(`DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`);
            return { dropped: true };
        }
    });
}

const SweepRunScopedDbsInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    runId: RunIdSchema,
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link sweepRunScopedDbs}. */
export interface SweepRunScopedDbsInput {
    /** Any URL of the cluster; admin statements always go through `postgres`. */
    readonly adminUrl: string;
    /** This run's fresh id; only names ending in it are dropped. */
    readonly runId: string;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/**
 * Drops, `WITH (FORCE)`, this run's run-scoped databases (`runScopedDbName`:
 * scratch DBs and clones a test creates on its own) that a crashed or killed
 * test left behind. Selection is `runScopedDbPattern`: `^<prefix>_<base>_<runId>$`,
 * never a template, a worker DB or another run's database. The run id is fresh
 * and owned by this run, so forcing is safe.
 *
 * @param input - {@link SweepRunScopedDbsInput}
 * @returns The databases dropped, sorted
 * @throws {AggregateError} When at least one drop failed (every one is attempted)
 */
export async function sweepRunScopedDbs(
    input: SweepRunScopedDbsInput
): Promise<{ readonly dropped: readonly string[] }> {
    const parsed = SweepRunScopedDbsInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const pattern = runScopedDbPattern({ prefix, runId: parsed.runId });
    const { dropped, failures } = await withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: maintenanceUrl(parsed.adminUrl),
        work: async (client) => {
            const names: string[] = [];
            const errors: { readonly name: string; readonly error: unknown }[] = [];
            for (const db of await listDatabases(client, `${prefix}_`)) {
                if (!pattern.test(db.name)) continue;
                try {
                    await client.query(
                        `DROP DATABASE IF EXISTS ${quoteDbName(db.name)} WITH (FORCE)`
                    );
                    names.push(db.name);
                } catch (error) {
                    errors.push({ name: db.name, error });
                }
            }
            return { dropped: names, failures: errors };
        }
    });
    if (failures.length > 0) {
        throw new AggregateError(
            failures.map((failure) => failure.error),
            `[test-db] could not drop run-scoped ${failures.map((f) => f.name).join(', ')}`
        );
    }
    return { dropped: [...dropped].sort() };
}
