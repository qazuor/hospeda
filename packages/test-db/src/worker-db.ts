/**
 * Per-worker databases: cloned from the template, dropped by the run that made
 * them, and swept when another run left them behind.
 */
import { z } from 'zod';
import {
    DbPrefixSchema,
    DEFAULT_DB_PREFIX,
    PoolIdSchema,
    PostgresUrlSchema,
    quoteDbName,
    RunIdSchema,
    SUITES,
    type Suite,
    templatePattern,
    withDatabase,
    workerDbName,
    workerDbPattern
} from './names';
import {
    createPgClient,
    databaseExists,
    listDatabases,
    parseCreationMarker,
    SQLSTATE_DUPLICATE_DATABASE,
    SQLSTATE_INVALID_CATALOG_NAME,
    SQLSTATE_OBJECT_IN_USE,
    type SqlClientFactory,
    SqlClientFactorySchema,
    sqlStateOf,
    withClient,
    writeCreationMarker
} from './sql-client';

/** Attempts at `CREATE DATABASE … TEMPLATE` while the template reports `object_in_use`. */
export const CLONE_ATTEMPTS = 5;
/** Default age after which another run's worker DB is stale. */
export const DEFAULT_STALE_HOURS = 6;

const FunctionSchema = <T>() => z.custom<T>((value) => typeof value === 'function');

const CloneWorkerDbInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    templateName: z.string(),
    suite: z.enum(SUITES),
    runId: RunIdSchema,
    poolId: PoolIdSchema,
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional(),
    now: FunctionSchema<() => Date>().optional(),
    sleep: FunctionSchema<(ms: number) => Promise<void>>().optional()
});

/** Input for {@link cloneWorkerDb}. */
export interface CloneWorkerDbInput {
    /** URL to the `postgres` maintenance DB. */
    readonly adminUrl: string;
    /** Name returned by `ensureTemplate`. */
    readonly templateName: string;
    /** Suite that owns the worker DB. */
    readonly suite: Suite;
    /** `HOSPEDA_TEST_RUN_ID` (`<wt6>_<run4>`). */
    readonly runId: string;
    /** `VITEST_POOL_ID` (1..99). */
    readonly poolId: number;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: clock for the creation marker. */
    readonly now?: () => Date;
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
 * Clones the template into this worker's DB and returns its URL. Idempotent per
 * name: an existing worker DB is reused as is (vitest runs the setup file once
 * per test file in the same worker), and a concurrent creator losing the race
 * (`42P04`) is treated as success.
 *
 * The new DB gets a creation marker comment, which is what lets
 * {@link sweepWorkerDbs} tell its age.
 *
 * @param input - {@link CloneWorkerDbInput}
 * @returns {@link CloneWorkerDbOutput}
 * @throws {Error} On invalid input, a missing template, or a template still in
 *   use after {@link CLONE_ATTEMPTS} attempts
 */
export async function cloneWorkerDb(input: CloneWorkerDbInput): Promise<CloneWorkerDbOutput> {
    const parsed = CloneWorkerDbInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    if (!templatePattern(prefix).test(parsed.templateName)) {
        throw new Error(
            `[test-db] "${parsed.templateName}" is not a template name for prefix "${prefix}"`
        );
    }
    const dbName = workerDbName({
        prefix,
        suite: parsed.suite,
        runId: parsed.runId,
        poolId: parsed.poolId
    });
    const url = withDatabase({ url: parsed.adminUrl, dbName });
    const sleep = parsed.sleep ?? defaultSleep;
    const now = parsed.now ?? (() => new Date());
    const quoted = quoteDbName(dbName);
    const createSql = `CREATE DATABASE ${quoted} TEMPLATE ${quoteDbName(parsed.templateName)}`;

    await withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: parsed.adminUrl,
        work: async (client) => {
            if (await databaseExists(client, dbName)) return;
            for (let attempt = 1; ; attempt++) {
                try {
                    await client.query(createSql);
                    break;
                } catch (error) {
                    const state = sqlStateOf(error);
                    if (state === SQLSTATE_DUPLICATE_DATABASE) return;
                    if (state === SQLSTATE_INVALID_CATALOG_NAME) {
                        throw new Error(
                            `[test-db] template ${parsed.templateName} does not exist; run ensureTemplate first`,
                            { cause: error }
                        );
                    }
                    if (state !== SQLSTATE_OBJECT_IN_USE || attempt >= CLONE_ATTEMPTS) throw error;
                    await sleep(250 * attempt);
                }
            }
            await writeCreationMarker(client, quoted, now());
        }
    });
    return { dbName, url };
}

const SweepWorkerDbsInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    runId: RunIdSchema.optional(),
    staleHours: z
        .number()
        .positive()
        .max(24 * 365)
        .optional(),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional(),
    now: FunctionSchema<() => Date>().optional()
});

/** Input for {@link sweepWorkerDbs}. */
export interface SweepWorkerDbsInput {
    /** URL to the `postgres` maintenance DB. */
    readonly adminUrl: string;
    /** This run's id: all of its worker DBs are dropped. */
    readonly runId?: string;
    /** Age after which another run's worker DB is stale. Default 6. */
    readonly staleHours?: number;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: the current time. */
    readonly now?: () => Date;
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
 * - this run's DBs: the run id matches. They are dropped `WITH (FORCE)`: the
 *   run is over and they are its own;
 * - another run's DB: it carries this package's creation marker, the marker is
 *   older than `staleHours`, and it has no connections. It is dropped without
 *   FORCE, so a connection that appears meanwhile makes the drop fail, and that
 *   DB is skipped. An unmarked DB is never stale (its age is unknown).
 *
 * @param input - {@link SweepWorkerDbsInput}
 * @returns {@link SweepWorkerDbsOutput}
 */
export async function sweepWorkerDbs(input: SweepWorkerDbsInput): Promise<SweepWorkerDbsOutput> {
    const parsed = SweepWorkerDbsInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const staleMs = (parsed.staleHours ?? DEFAULT_STALE_HOURS) * 3_600_000;
    const nowMs = (parsed.now ?? (() => new Date()))().getTime();
    const pattern = workerDbPattern(prefix);

    const dropped = await withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: parsed.adminUrl,
        work: async (client) => {
            const names: string[] = [];
            for (const db of await listDatabases(client, `${prefix}_`)) {
                const match = pattern.exec(db.name);
                if (match === null) continue;
                const quoted = quoteDbName(db.name);

                if (parsed.runId !== undefined && match[2] === parsed.runId) {
                    await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
                    names.push(db.name);
                    continue;
                }

                const createdAt = parseCreationMarker(db.comment);
                if (createdAt === null || nowMs - createdAt.getTime() <= staleMs) continue;
                if (db.connections > 0) continue;
                try {
                    await client.query(`DROP DATABASE IF EXISTS ${quoted}`);
                    names.push(db.name);
                } catch (error) {
                    if (sqlStateOf(error) !== SQLSTATE_OBJECT_IN_USE) throw error;
                }
            }
            return names;
        }
    });
    return { dropped: [...dropped].sort() };
}
