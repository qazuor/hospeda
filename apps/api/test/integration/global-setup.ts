/**
 * Global setup for `apps/api`'s integration suite, `test/integration/**`
 * (HOS-247; widened to the whole tree by HOS-1891; template wiring HOS-2799 F5
 * T-5.2).
 *
 * Runs ONCE before any worker starts and ONCE after all workers finish:
 *   - setup: `setupIntegrationSuite` (`@repo/test-db`) waits for PostgreSQL,
 *     sweeps stale worker DBs of other runs, ensures the shared template
 *     `hospeda_it_tpl_<hash8>` (extensions, versioned migrations from
 *     `packages/db` and the extras carril, every step fatal) and mints a fresh
 *     `HOSPEDA_TEST_RUN_ID`. Its variables are copied into this process so every
 *     worker inherits them;
 *   - each worker: `@repo/test-db/vitest-worker-setup` (the FIRST setupFile,
 *     before `env-setup.ts`) clones `hospeda_it_api_<wt6>_<run4>_w<pool>` and
 *     points `HOSPEDA_DATABASE_URL`, `HOSPEDA_TEST_DATABASE_URL` and (when set)
 *     `HOSPEDA_TEST_REDIS_URL` (logical DB = pool id) at that worker's resources;
 *   - teardown: drops this run's api worker DBs. No fixed-name database is
 *     dropped any more, so two worktrees never collide.
 *
 * `HOSPEDA_TEST_DATABASE_NAME` is DEPRECATED: worker names are namespaced per
 * worktree and run. It still pins the worker DB name, only with one worker and
 * only inside the `hospeda_it_` namespace.
 *
 * ## Why overriding `HOSPEDA_DATABASE_URL` is load-bearing, not cosmetic
 *
 * `apps/api/test/e2e/setup/test-database.ts` (the `testDb` singleton the
 * suite's lifecycle hooks use) reads `process.env.HOSPEDA_DATABASE_URL`
 * exclusively, and its `clean()` runs `TRUNCATE ... CASCADE` on every table
 * between tests. In CI, `.github/workflows/ci.yml` sets a workflow-level
 * `HOSPEDA_DATABASE_URL: ${{ secrets.HOSPEDA_DATABASE_URL }}` for every job,
 * a value that may point at a real database. The worker setup overwrites it
 * with the worker DB's URL before `env-setup.ts` (dotenv never overrides a set
 * variable) or any test module runs, and it THROWS when it cannot, so no test
 * ever runs against the inherited value. That is the safety mechanism; it used
 * to live in this file.
 *
 * The cluster is `HOSPEDA_TEST_DATABASE_URL` (else the local docker default);
 * `HOSPEDA_DATABASE_URL` is never used to pick the cluster on which databases
 * are created and dropped.
 *
 * Wired through `globalSetup` in `vitest.config.integration.ts`.
 *
 * @module test/integration/global-setup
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
        suite: 'api',
        env: process.env,
        maxWorkers: project.config.maxWorkers,
        migrationsDir: resolve(REPO_ROOT, 'packages/db/src/migrations'),
        worktreeRoot: REPO_ROOT,
        log: (line) => console.info(`[api-integration-setup] ${line}`)
    });
    Object.assign(process.env, run.exports);

    // Neutralize the platform-injected `CI` env var for THIS suite only.
    //
    // `quota-enforcement.test.ts` and `vault-roundtrip.test.ts` authenticate
    // via mock-actor headers (`x-mock-actor-id` etc.), accepted by
    // `actorMiddleware` only when `isMockActorAllowed()` in
    // `src/middlewares/actor.ts` returns true:
    //   NODE_ENV === 'test' && HOSPEDA_ALLOW_MOCK_ACTOR === 'true' && CI !== 'true'
    // GitHub Actions sets `CI=true` for every job by default, so — before
    // this override — every mock-actor-authenticated request in this suite
    // would silently fall back to a guest actor (401) the moment it actually
    // ran in CI (HOS-247).
    //
    // The `CI !== 'true'` guard exists to stop mock-actor auth from being
    // exploitable in an environment with real tokens/credentials. That does
    // not apply here: this job runs against disposable per-worker databases
    // (dropped in `teardown()`) with no real user tokens, gated behind
    // `HOSPEDA_ALLOW_MOCK_ACTOR` which the test files themselves opt into
    // explicitly. Deleting `CI` here — before any worker fork spawns, so every
    // fork inherits the change — is scoped to this `globalSetup` alone; it does
    // not touch `ci.yml`, does not affect any other job, and does not weaken the
    // guard for the (currently non-existent) case of `test/e2e/**` running in
    // real CI.
    delete process.env.CI;
}

/** Vitest globalSetup teardown — runs ONCE after the last worker exits. */
export async function teardown(): Promise<void> {
    if (run === null) return;
    try {
        const { dropped } = await teardownIntegrationSuite({ setup: run });
        console.info(`[api-integration-teardown] dropped: ${dropped.join(', ') || '(none)'}`);
    } catch (error) {
        console.warn(`[api-integration-teardown] ${String(error)}`);
    } finally {
        run = null;
    }
}
