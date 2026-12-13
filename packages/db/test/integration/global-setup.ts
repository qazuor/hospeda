/**
 * Global setup for `packages/db` integration tests (SPEC-061; template wiring
 * HOS-2799 F5 T-5.2).
 *
 * Runs ONCE before any worker starts and ONCE after all workers finish:
 *   - setup: `setupIntegrationSuite` (`@repo/test-db`) waits for PostgreSQL,
 *     sweeps stale worker DBs of other runs, ensures the template
 *     `hospeda_it_tpl_<hash8>` (extensions, versioned migrations via
 *     `drizzle-kit migrate` (SPEC-178) and the extras carril, every step fatal),
 *     and mints a fresh `HOSPEDA_TEST_RUN_ID`. Its variables are copied into this
 *     process so every worker inherits them;
 *   - each worker: `@repo/test-db/vitest-worker-setup` (first setupFile) clones
 *     `hospeda_it_db_<wt6>_<run4>_w<pool>`, points `HOSPEDA_TEST_DATABASE_URL` at
 *     it and sets `HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED=1` (the template recipe
 *     applies the extras or fails, so they are always there);
 *   - teardown: drops this run's db worker DBs.
 *
 * `HOSPEDA_TEST_DATABASE_NAME` (HOS-2679) is DEPRECATED: worker names are
 * namespaced per worktree and run. It still pins the worker DB name, only with
 * one worker and only inside the `hospeda_it_` namespace.
 *
 * Wired through `globalSetup` in `vitest.config.integration.ts`.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type SetupIntegrationSuiteOutput,
    setupIntegrationSuite,
    teardownIntegrationSuite
} from '@repo/test-db';
import type { TestProject } from 'vitest/node';

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = resolve(PKG_DIR, '../..');

let run: SetupIntegrationSuiteOutput | null = null;

/** Vitest globalSetup entry — runs ONCE before any worker. */
export async function setup(project: TestProject): Promise<void> {
    run = await setupIntegrationSuite({
        suite: 'db',
        env: process.env,
        maxWorkers: project.config.maxWorkers,
        migrationsDir: resolve(PKG_DIR, 'src/migrations'),
        worktreeRoot: REPO_ROOT,
        log: (line) => console.info(`[integration-setup] ${line}`)
    });
    Object.assign(process.env, run.exports);
}

/** Vitest globalSetup teardown — runs ONCE after the last worker exits. */
export async function teardown(): Promise<void> {
    if (run === null) return;
    try {
        const { dropped } = await teardownIntegrationSuite({ setup: run });
        console.info(`[integration-teardown] dropped: ${dropped.join(', ') || '(none)'}`);
    } catch (error) {
        console.warn(`[integration-teardown] ${String(error)}`);
    } finally {
        run = null;
    }
}
