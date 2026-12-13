/**
 * Global setup for `packages/service-core` real-DB integration tests
 * (SPEC-080; template wiring HOS-2799 F5 T-5.2).
 *
 * - setup: `setupIntegrationSuite` (`@repo/test-db`) waits for PostgreSQL,
 *   sweeps stale worker DBs of other runs, ensures the shared template
 *   `hospeda_it_tpl_<hash8>` (extensions, versioned migrations and the extras
 *   carril, every step fatal) and mints a fresh `HOSPEDA_TEST_RUN_ID`;
 * - each worker: `@repo/test-db/vitest-worker-setup` (first setupFile) clones
 *   `hospeda_it_sc_<wt6>_<run4>_w<pool>` and points `HOSPEDA_TEST_DATABASE_URL`
 *   at it. Every worker has its own database and runs one file at a time, so
 *   files never serialize against each other (the `sweep-serial-setup.ts`
 *   advisory locks were removed in T-5.6; see `require-db-setup.ts`);
 * - teardown: drops this run's service-core worker DBs and the rank directory.
 *
 * `HOSPEDA_SERVICE_TEST_DB_NAME` is DEPRECATED: worker names are namespaced per
 * worktree and run. It still pins the database name, only with one worker
 * (this suite runs several, so setting it throws) and only inside the
 * `hospeda_it_` namespace.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type SetupIntegrationSuiteOutput,
    setupIntegrationSuite,
    teardownIntegrationSuite
} from '@repo/test-db';
import type { TestProject } from 'vitest/node';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

let run: SetupIntegrationSuiteOutput | null = null;

/** Per-run directory where `support/plan-version-rank.ts` claims its exclusive rank blocks
 * (HOS-2176); fresh for every run, announced to the forked workers, removed at teardown. */
let rankRunDir: string | null = null;

/** Vitest globalSetup entry: runs ONCE before any worker. */
export async function setup(project: TestProject): Promise<void> {
    run = await setupIntegrationSuite({
        suite: 'sc',
        env: process.env,
        maxWorkers: project.config.maxWorkers,
        migrationsDir: resolve(REPO_ROOT, 'packages/db/src/migrations'),
        worktreeRoot: REPO_ROOT,
        log: (line) => console.info(`[service-integration-setup] ${line}`)
    });
    Object.assign(process.env, run.exports);

    // Rank-block directory (HOS-2176): one fresh empty directory per run — fresh implies cleared —
    // so every forked worker claims a distinct block of plan-version ranks by exclusively creating
    // marker files inside it. Worker processes inherit this main-process environment (the run
    // variables above reach them the same way). `mkdtempSync` never hands out a name a concurrent
    // run could share.
    rankRunDir = mkdtempSync(join(tmpdir(), 'hospeda-service-rank-run-'));
    process.env.HOSPEDA_SERVICE_TEST_RANK_DIR = rankRunDir;
    console.info(`[service-integration-setup] rank run dir "${rankRunDir}".`);
}

/** Vitest globalSetup teardown: runs ONCE after the last worker exits. */
export async function teardown(): Promise<void> {
    if (rankRunDir) {
        try {
            rmSync(rankRunDir, { recursive: true, force: true });
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.warn(`[service-integration-teardown] Failed to remove rank run dir: ${msg}`);
        } finally {
            rankRunDir = null;
        }
    }
    if (run === null) return;
    try {
        const { dropped } = await teardownIntegrationSuite({ setup: run });
        console.info(`[service-integration-teardown] dropped: ${dropped.join(', ') || '(none)'}`);
    } catch (error) {
        console.warn(`[service-integration-teardown] ${String(error)}`);
    } finally {
        run = null;
    }
}
