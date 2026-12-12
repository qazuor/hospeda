/**
 * The per-worker half of the integration wiring (HOS-2799 F5, T-5.2).
 *
 * `@repo/test-db/vitest-worker-setup` (the first setupFile of every integration
 * config) calls {@link setupWorkerDb} with the worker's environment and copies
 * the returned `exports` into it, before any other setup file or test module
 * reads a database URL.
 */
import { z } from 'zod';
import { PoolIdSchema, PostgresUrlSchema, RunIdSchema, resolveDbPrefix, SUITES } from './names';
import { workerRedisUrl } from './redis';
import type { SqlClientFactory } from './sql-client';
import { SUITE_ENV } from './suite-setup';
import { cloneWorkerDb } from './worker-db';

const EnvSchema = z.record(z.string(), z.string().optional());

/** Input for {@link setupWorkerDb}. */
export interface SetupWorkerDbInput {
    /** The worker's environment (inherited from the globalSetup; read only). */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link setupWorkerDb}. */
export interface SetupWorkerDbOutput {
    /** This worker's database. */
    readonly dbName: string;
    /** Its URL. */
    readonly url: string;
    /** Variables to copy into the worker environment. */
    readonly exports: Readonly<Record<string, string>>;
}

/** Reads a variable the globalSetup must have exported. */
function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
    const value = env[name];
    if (value === undefined || value === '') {
        throw new Error(
            `[test-db] ${name} is not set: the integration globalSetup must call setupIntegrationSuite and export its variables before workers start`
        );
    }
    return value;
}

/**
 * Clones (or reuses) this worker's database and returns the variables that
 * point the worker at it:
 *
 * - `HOSPEDA_DATABASE_URL` and `HOSPEDA_TEST_DATABASE_URL`, always. Overwriting
 *   `HOSPEDA_DATABASE_URL` is the api suite's safety mechanism: `testDb` TRUNCATEs
 *   whatever it names, and in CI the workflow sets it to a secret.
 * - `HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED=1` for the db suite: the template
 *   recipe applies the extras or fails, so they are always there.
 * - `HOSPEDA_TEST_REDIS_URL` rewritten to logical DB `VITEST_POOL_ID` for the api
 *   suite, when it is set.
 *
 * Idempotent: vitest runs setup files once per test file, and a worker DB that
 * already exists for this run and template is reused.
 *
 * @param input - {@link SetupWorkerDbInput}
 * @returns {@link SetupWorkerDbOutput}
 * @throws {Error} When the globalSetup variables are missing, or a legacy pinned
 *   name is used by a worker other than the first
 */
export async function setupWorkerDb(input: SetupWorkerDbInput): Promise<SetupWorkerDbOutput> {
    const env = EnvSchema.parse({ ...input.env });
    const suite = z.enum(SUITES).parse(required(env, SUITE_ENV.suite));
    const runId = RunIdSchema.parse(required(env, SUITE_ENV.runId));
    const adminUrl = PostgresUrlSchema.parse(required(env, SUITE_ENV.adminUrl));
    const templateName = required(env, SUITE_ENV.template);
    const poolId = PoolIdSchema.parse(Number(env.VITEST_POOL_ID ?? '1'));
    const pinned = env[SUITE_ENV.pinnedName] ?? '';
    if (pinned !== '' && poolId !== 1) {
        throw new Error(
            `[test-db] a legacy override pins the database "${pinned}", which is only valid with 1 worker; worker ${poolId} cannot share it`
        );
    }
    const { prefix } = resolveDbPrefix({ env });

    const { dbName, url } = await cloneWorkerDb({
        adminUrl,
        templateName,
        suite,
        runId,
        poolId,
        prefix,
        ...(pinned === '' ? {} : { dbName: pinned }),
        ...(input.clientFactory === undefined ? {} : { clientFactory: input.clientFactory })
    });

    const exports: Record<string, string> = {
        HOSPEDA_DATABASE_URL: url,
        HOSPEDA_TEST_DATABASE_URL: url
    };
    if (suite === 'db') exports.HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED = '1';
    const redisBase = env.HOSPEDA_TEST_REDIS_URL;
    if (suite === 'api' && redisBase !== undefined && redisBase !== '') {
        exports.HOSPEDA_TEST_REDIS_URL = workerRedisUrl({ baseUrl: redisBase, poolId }).url;
    }
    return { dbName, url, exports };
}
