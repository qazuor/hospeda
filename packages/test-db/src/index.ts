/**
 * `@repo/test-db`: the integration database harness (HOS-2799 F5).
 *
 * Test-only. One template database per migration hash, one database cloned from
 * it per vitest worker, and the sweeps that clean them up.
 */
export {
    type CreateDbPackageMigratorInput,
    type CreateDbPackageMigratorOutput,
    createDbPackageMigrator,
    type ExecCommand,
    REQUIRED_EXTENSIONS
} from './db-package-migrator';
export {
    type ComputeMigrationHashInput,
    type ComputeMigrationHashOutput,
    computeMigrationHash
} from './migration-hash';
export {
    adminUrlFromEnv,
    assertPinnableDbName,
    createRunId,
    DB_NAME_PATTERN,
    DEFAULT_DB_PREFIX,
    LOCAL_ADMIN_URL,
    MAX_SCRATCH_BASE_LENGTH,
    resolveDbPrefix,
    runScopedDbName,
    runScopedDbPattern,
    SUITES,
    type Suite
} from './names';
export { TEMPLATE_RECIPE_VERSION } from './recipe';
export {
    MAX_REDIS_DB,
    type WorkerRedisUrlInput,
    type WorkerRedisUrlOutput,
    workerRedisUrl
} from './redis';
export type { SqlClient, SqlClientFactory, SqlRow } from './sql-client';
export {
    CONNECT_ATTEMPTS,
    LEGACY_DB_NAME_VARS,
    type SetupIntegrationSuiteInput,
    type SetupIntegrationSuiteOutput,
    SUITE_ENV,
    setupIntegrationSuite,
    type TeardownIntegrationSuiteInput,
    type TeardownIntegrationSuiteOutput,
    teardownIntegrationSuite
} from './suite-setup';
export {
    type EnsureTemplateInput,
    type EnsureTemplateOutput,
    ensureTemplate,
    type PruneTemplatesInput,
    type PruneTemplatesOutput,
    pruneTemplates
} from './template';
export {
    type CloneWorkerDbInput,
    type CloneWorkerDbOutput,
    cloneWorkerDb,
    DEFAULT_STALE_HOURS,
    type DropPinnedDbInput,
    type DropPinnedDbOutput,
    dropPinnedDb,
    MIN_STALE_HOURS,
    type SweepRunScopedDbsInput,
    type SweepWorkerDbsInput,
    type SweepWorkerDbsOutput,
    sweepRunScopedDbs,
    sweepWorkerDbs
} from './worker-db';
export {
    type SetupWorkerDbInput,
    type SetupWorkerDbOutput,
    setupWorkerDb
} from './worker-setup';
