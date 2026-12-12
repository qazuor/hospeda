/**
 * Global setup for `packages/seed` real-DB integration tests (HOS-25; template
 * wiring HOS-2799 F5 T-5.2).
 *
 * The versioned seed data-migration tests (runner, ledger, fkGuard,
 * safeDelete, baselineStamp, lifecycle) exercise the real
 * migration runner + `seed_migrations` ledger against a live PostgreSQL
 * database. They MUST NOT run in the sharded unit-test job (which has no
 * database), so they live in the integration carril and are provisioned here.
 *
 * Runs ONCE before any worker starts and ONCE after all workers finish:
 *   - setup: `setupIntegrationSuite` (`@repo/test-db`) waits for PostgreSQL,
 *     sweeps stale worker DBs of other runs, ensures the template
 *     `hospeda_it_tpl_<hash8>` (extensions, versioned migrations including the
 *     `seed_migrations` ledger table, and the extras carril, every step fatal),
 *     and mints a fresh `HOSPEDA_TEST_RUN_ID`. Its variables are copied into this
 *     process so every worker inherits them; the run id also namespaces the
 *     extra databases some seed tests create (`runScopedDbName` from
 *     `@repo/test-db`, used by `support/scratch-database.ts`);
 *   - each worker: `@repo/test-db/vitest-worker-setup` (first setupFile) clones
 *     `hospeda_it_seed_<wt6>_<run4>_w<pool>` and points BOTH
 *     `HOSPEDA_DATABASE_URL` (each test's own `new Pool(...)` reads it) and
 *     `HOSPEDA_TEST_DATABASE_URL` at it;
 *   - teardown: drops this run's seed worker DBs.
 *
 * `HOSPEDA_SEED_INTEGRATION_DB_NAME` is DEPRECATED: worker names are namespaced
 * per worktree and run. It still pins the worker DB name, only with one worker
 * and only inside the `hospeda_it_` namespace.
 *
 * Wired through `globalSetup` in `vitest.integration.config.ts`.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type SetupIntegrationSuiteOutput,
    setupIntegrationSuite,
    teardownIntegrationSuite
} from '@repo/test-db';
import type { TestProject } from 'vitest/node';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

let run: SetupIntegrationSuiteOutput | null = null;

/** Vitest globalSetup entry — runs ONCE before any worker. */
export async function setup(project: TestProject): Promise<void> {
    run = await setupIntegrationSuite({
        suite: 'seed',
        env: process.env,
        maxWorkers: project.config.maxWorkers,
        migrationsDir: resolve(REPO_ROOT, 'packages/db/src/migrations'),
        worktreeRoot: REPO_ROOT,
        log: (line) => console.info(`[seed-integration-setup] ${line}`)
    });
    Object.assign(process.env, run.exports);
}

/** Vitest globalSetup teardown — runs ONCE after the last worker exits. */
export async function teardown(): Promise<void> {
    if (run === null) return;
    try {
        const { dropped } = await teardownIntegrationSuite({ setup: run });
        console.info(`[seed-integration-teardown] dropped: ${dropped.join(', ') || '(none)'}`);
    } catch (error) {
        console.warn(`[seed-integration-teardown] ${String(error)}`);
    } finally {
        run = null;
    }
}
