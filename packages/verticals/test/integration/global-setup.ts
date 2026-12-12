/**
 * Global setup for the `@repo/verticals` integration tests (HOS-1435; template
 * wiring HOS-2799 F5 T-5.2).
 *
 * Runs ONCE before any worker and ONCE after all of them:
 *   - setup: `setupIntegrationSuite` (`@repo/test-db`) waits for PostgreSQL,
 *     sweeps stale worker DBs of other runs, ensures the template
 *     `hospeda_it_tpl_<hash8>` (built once per migration hash with the shared
 *     recipe: extensions, versioned migrations and the extras carril, all fatal,
 *     which the catalog's immutability needs), and mints a fresh
 *     `HOSPEDA_TEST_RUN_ID`. Its variables are copied into this process so every
 *     worker inherits them;
 *   - each worker: `@repo/test-db/vitest-worker-setup` (first setupFile) clones
 *     `hospeda_it_vert_<wt6>_<run4>_w<pool>` and points
 *     `HOSPEDA_TEST_DATABASE_URL` at it;
 *   - teardown: drops this run's verticals worker DBs. No fixed-name database is
 *     dropped any more, so two worktrees never collide.
 */
import { resolve } from 'node:path';
import {
    type SetupIntegrationSuiteOutput,
    setupIntegrationSuite,
    teardownIntegrationSuite
} from '@repo/test-db';
import type { TestProject } from 'vitest/node';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

let run: SetupIntegrationSuiteOutput | null = null;

/** Vitest globalSetup entry: runs ONCE before any worker. */
export async function setup(project: TestProject): Promise<void> {
    run = await setupIntegrationSuite({
        suite: 'vert',
        env: process.env,
        maxWorkers: project.config.maxWorkers,
        migrationsDir: resolve(REPO_ROOT, 'packages/db/src/migrations'),
        worktreeRoot: REPO_ROOT,
        log: (line) => console.info(`[verticals-integration-setup] ${line}`)
    });
    Object.assign(process.env, run.exports);
}

/** Vitest globalSetup teardown: runs ONCE after the last worker exits. */
export async function teardown(): Promise<void> {
    if (run === null) return;
    try {
        const { dropped } = await teardownIntegrationSuite({ setup: run });
        console.info(`[verticals-integration-teardown] dropped: ${dropped.join(', ') || '(none)'}`);
    } catch (error) {
        console.warn(`[verticals-integration-teardown] ${String(error)}`);
    } finally {
        run = null;
    }
}
