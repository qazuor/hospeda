/**
 * The integration suites' globalSetup and teardown (HOS-2799 F5, T-5.2).
 *
 * A suite's globalSetup calls {@link setupIntegrationSuite} once in the vitest
 * main process and copies its `exports` into the environment, which every worker
 * inherits. The first setupFile (`@repo/test-db/vitest-worker-setup`) reads those
 * variables and clones this worker's database. The teardown calls
 * {@link teardownIntegrationSuite} with the setup's output.
 */
import { z } from 'zod';
import {
    adminUrlFromEnv,
    assertPinnableDbName,
    createRunId,
    resolveDbPrefix,
    SUITES,
    type Suite
} from './names';
import {
    createPgClient,
    type SqlClientFactory,
    SqlClientFactorySchema,
    withClient
} from './sql-client';
import { ensureTemplate } from './template';
import { dropPinnedDb, sweepRunScopedDbs, sweepWorkerDbs } from './worker-db';

/** Variables the globalSetup exports to the workers. */
export const SUITE_ENV = {
    /** Fresh `<wt6>_<run4>` of this run; scopes the worker names and the teardown drop. */
    runId: 'HOSPEDA_TEST_RUN_ID',
    /** The suite that owns the worker DBs. */
    suite: 'HOSPEDA_TEST_DB_SUITE',
    /** The template every worker clones. */
    template: 'HOSPEDA_TEST_DB_TEMPLATE',
    /** Maintenance-DB URL of the cluster. */
    adminUrl: 'HOSPEDA_TEST_DB_ADMIN_URL',
    /** Name pinned by a legacy override variable, or empty. */
    pinnedName: 'HOSPEDA_TEST_DB_PINNED_NAME'
} as const;

/**
 * DEPRECATED per-suite override variables. Each one still pins the worker DB
 * name, which is only valid with one worker; with more, the setup throws.
 * verticals never had one.
 */
export const LEGACY_DB_NAME_VARS: Readonly<Record<Suite, string | null>> = {
    api: 'HOSPEDA_TEST_DATABASE_NAME',
    db: 'HOSPEDA_TEST_DATABASE_NAME',
    sc: 'HOSPEDA_SERVICE_TEST_DB_NAME',
    seed: 'HOSPEDA_SEED_INTEGRATION_DB_NAME',
    vert: null
};

/** Connection attempts before the setup gives up on the cluster (docker warm-up). */
export const CONNECT_ATTEMPTS = 5;

const EnvSchema = z.record(z.string(), z.string().optional());

const SetupInputSchema = z.object({
    suite: z.enum(SUITES),
    env: EnvSchema,
    maxWorkers: z.number().int().min(1),
    migrationsDir: z.string().min(1),
    worktreeRoot: z.string().min(1),
    log: z.custom<(line: string) => void>((value) => typeof value === 'function'),
    runMigrations: z
        .custom<(dbUrl: string) => Promise<void>>((value) => typeof value === 'function')
        .optional(),
    clientFactory: SqlClientFactorySchema.optional(),
    sleep: z
        .custom<(ms: number) => Promise<void>>((value) => typeof value === 'function')
        .optional(),
    random: z
        .custom<(size: number) => Uint8Array>((value) => typeof value === 'function')
        .optional()
});

/** Input for {@link setupIntegrationSuite}. */
export interface SetupIntegrationSuiteInput {
    /** Suite that owns the worker DBs. */
    readonly suite: Suite;
    /** Environment of the vitest main process (read only; a copy is validated). */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Resolved `maxWorkers` of the vitest project (`project.config.maxWorkers`). */
    readonly maxWorkers: number;
    /** Absolute path to `packages/db/src/migrations`. */
    readonly migrationsDir: string;
    /** Repository (worktree) root; its hash is the `<wt6>` of the run id. */
    readonly worktreeRoot: string;
    /** Line sink for progress (`template built|reused`, timings). */
    readonly log: (line: string) => void;
    /** TEST SEAM ONLY: replaces the template recipe. Suites never pass it. */
    readonly runMigrations?: (dbUrl: string) => Promise<void>;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: delay between connection attempts. */
    readonly sleep?: (ms: number) => Promise<void>;
    /** Test seam: byte source of the run id. */
    readonly random?: (size: number) => Uint8Array;
}

/** Output of {@link setupIntegrationSuite}; also the input of the teardown. */
export interface SetupIntegrationSuiteOutput {
    /** The suite. */
    readonly suite: Suite;
    /** This run's fresh id. */
    readonly runId: string;
    /** Namespace in use. */
    readonly prefix: string;
    /** Maintenance-DB URL. */
    readonly adminUrl: string;
    /** The template the workers clone. */
    readonly templateName: string;
    /** True when this setup built the template. */
    readonly created: boolean;
    /** Legacy pinned name, or null. */
    readonly pinnedDbName: string | null;
    /** Variables to copy into the main-process environment before workers start. */
    readonly exports: Readonly<Record<string, string>>;
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

/** Retries a trivial query so a cluster that is still starting is waited for. */
async function waitForCluster(input: {
    readonly adminUrl: string;
    readonly factory: SqlClientFactory;
    readonly sleep: (ms: number) => Promise<void>;
    readonly log: (line: string) => void;
}): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            await withClient({
                factory: input.factory,
                url: input.adminUrl,
                work: async (client) => {
                    await client.query('SELECT 1');
                }
            });
            return;
        } catch (error) {
            if (attempt >= CONNECT_ATTEMPTS) {
                throw new Error(
                    `[test-db] cannot connect to PostgreSQL after ${CONNECT_ATTEMPTS} attempts (is Docker running? "pnpm db:start")`,
                    { cause: error }
                );
            }
            input.log(`[test-db] PostgreSQL not ready (attempt ${attempt}/${CONNECT_ATTEMPTS})`);
            await input.sleep(2_000);
        }
    }
}

/** Reads the legacy override of a suite, enforcing the one-worker rule. */
function resolvePinnedName(input: {
    readonly suite: Suite;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly prefix: string;
    readonly maxWorkers: number;
    readonly log: (line: string) => void;
}): string | null {
    const variable = LEGACY_DB_NAME_VARS[input.suite];
    if (variable === null) return null;
    const value = input.env[variable];
    if (value === undefined || value === '') return null;
    if (input.maxWorkers > 1) {
        throw new Error(
            `[test-db] ${variable}=${value} pins ONE database name, which is only valid with 1 worker (this run has ${input.maxWorkers}). Unset it: worker names are namespaced per worktree and run.`
        );
    }
    input.log(
        `[test-db] ${variable} is DEPRECATED: worker names are namespaced per worktree and run, so it is no longer needed.`
    );
    return assertPinnableDbName({ prefix: input.prefix, name: value });
}

/**
 * The integration globalSetup: waits for the cluster, sweeps other runs' stale
 * worker DBs, ensures the template, and mints a FRESH run id (an inherited
 * `HOSPEDA_TEST_RUN_ID` is ignored and overwritten: reusing one makes two runs
 * share, and drop, each other's databases). It never drops a fixed-name DB; a
 * legacy pinned name is dropped so it starts fresh, as the old setups did.
 *
 * The stale sweep is best effort: a failure is logged, not thrown.
 *
 * @param input - {@link SetupIntegrationSuiteInput}
 * @returns {@link SetupIntegrationSuiteOutput}
 * @throws {Error} When the cluster is unreachable, the template cannot be built,
 *   or a legacy override is invalid or combined with more than one worker
 */
export async function setupIntegrationSuite(
    input: SetupIntegrationSuiteInput
): Promise<SetupIntegrationSuiteOutput> {
    const parsed = SetupInputSchema.parse({ ...input, env: { ...input.env } });
    const { suite, env, log } = parsed;
    const factory = parsed.clientFactory ?? createPgClient;
    const { prefix } = resolveDbPrefix({ env });
    const { adminUrl } = adminUrlFromEnv({ env });
    const pinnedDbName = resolvePinnedName({
        suite,
        env,
        prefix,
        maxWorkers: parsed.maxWorkers,
        log
    });

    await waitForCluster({ adminUrl, factory, sleep: parsed.sleep ?? defaultSleep, log });

    try {
        const { dropped } = await sweepWorkerDbs({ adminUrl, prefix, clientFactory: factory });
        if (dropped.length > 0)
            log(`[test-db] stale worker databases dropped: ${dropped.join(', ')}`);
    } catch (error) {
        log(`[test-db] stale sweep failed (continuing): ${String(error)}`);
    }

    const started = Date.now();
    const { templateName, created } = await ensureTemplate({
        adminUrl,
        migrationsDir: parsed.migrationsDir,
        env,
        prefix,
        clientFactory: factory,
        ...(parsed.runMigrations === undefined ? {} : { runMigrations: parsed.runMigrations })
    });
    log(
        `[test-db] ${created ? 'template built' : 'template reused'}: ${templateName} (${Date.now() - started} ms)`
    );

    if (pinnedDbName !== null) {
        await dropPinnedDb({ adminUrl, dbName: pinnedDbName, prefix, clientFactory: factory });
    }

    const { runId } = createRunId({
        worktreeRoot: parsed.worktreeRoot,
        ...(parsed.random === undefined ? {} : { random: parsed.random })
    });
    log(`[test-db] suite ${suite}, run id ${runId}`);

    return {
        suite,
        runId,
        prefix,
        adminUrl,
        templateName,
        created,
        pinnedDbName,
        exports: {
            [SUITE_ENV.runId]: runId,
            [SUITE_ENV.suite]: suite,
            [SUITE_ENV.template]: templateName,
            [SUITE_ENV.adminUrl]: adminUrl,
            [SUITE_ENV.pinnedName]: pinnedDbName ?? ''
        }
    };
}

/** Input for {@link teardownIntegrationSuite}: the setup's output, plus seams. */
export interface TeardownIntegrationSuiteInput {
    /** What {@link setupIntegrationSuite} returned. */
    readonly setup: Pick<
        SetupIntegrationSuiteOutput,
        'suite' | 'runId' | 'prefix' | 'adminUrl' | 'pinnedDbName'
    >;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link teardownIntegrationSuite}. */
export interface TeardownIntegrationSuiteOutput {
    /** Databases dropped, sorted. */
    readonly dropped: readonly string[];
}

/**
 * The integration teardown: drops this run's worker DBs of this suite
 * (`sweepWorkerDbs({ runId, suite })`), this run's run-scoped databases a
 * crashed test left behind (`sweepRunScopedDbs`, `WITH (FORCE)`: the run id is
 * fresh and owned) and the legacy pinned DB, if any. Templates are never
 * dropped here.
 *
 * @param input - {@link TeardownIntegrationSuiteInput}
 * @returns {@link TeardownIntegrationSuiteOutput}
 * @throws {AggregateError} When a drop fails (the next run's stale sweep retries it)
 */
export async function teardownIntegrationSuite(
    input: TeardownIntegrationSuiteInput
): Promise<TeardownIntegrationSuiteOutput> {
    const { setup } = input;
    const factory = input.clientFactory ?? createPgClient;
    const { dropped } = await sweepWorkerDbs({
        adminUrl: setup.adminUrl,
        runId: setup.runId,
        suite: setup.suite,
        prefix: setup.prefix,
        clientFactory: factory
    });
    const scoped = await sweepRunScopedDbs({
        adminUrl: setup.adminUrl,
        runId: setup.runId,
        prefix: setup.prefix,
        clientFactory: factory
    });
    const names = [...dropped, ...scoped.dropped];
    if (setup.pinnedDbName !== null) {
        const pinned = await dropPinnedDb({
            adminUrl: setup.adminUrl,
            dbName: setup.pinnedDbName,
            prefix: setup.prefix,
            clientFactory: factory
        });
        if (pinned.dropped) names.push(setup.pinnedDbName);
    }
    return { dropped: names.sort() };
}
