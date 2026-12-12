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
    createRunId,
    DB_NAME_PATTERN,
    DEFAULT_DB_PREFIX,
    resolveDbPrefix,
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
    MIN_STALE_HOURS,
    type SweepWorkerDbsInput,
    type SweepWorkerDbsOutput,
    sweepWorkerDbs
} from './worker-db';
