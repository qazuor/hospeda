import path from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for `packages/db` integration tests (SPEC-061).
 *
 * Distinct from the unit-test config:
 * - Runs ONLY against `test/integration/**` files (matches `*.test.ts` and
 *   `*.integration.test.ts`).
 * - Wires `globalSetup` so the shared `@repo/test-db` template is ensured once
 *   per run, and the FIRST setupFile so each worker clones its own database
 *   (`hospeda_it_db_<wt6>_<run4>_w<pool>`), dropped at teardown (HOS-2799 F5).
 * - Uses `pool: 'forks'` with `fileParallelism: false` (maxWorkers 1). Tests that rely on
 *   `withCleanSlate` (TRUNCATE-based) cannot share a worker pool with
 *   parallel tests because one fork's TRUNCATE wipes another fork's just-
 *   committed rows mid-test (causing FK 23503 errors). The `withTestTransaction`
 *   tests would be safe to parallelize, but mixing both styles in the same
 *   process pool requires serial execution. Wall-clock cost is small; the
 *   tests are I/O-bound rather than CPU-bound.
 * - Bumps timeouts to absorb slower DB-bound assertions.
 *
 * Vitest 4 (HOS-28): `poolOptions` was removed. Serial execution is now
 * expressed with top-level `fileParallelism: false` (which forces
 * `maxWorkers: 1`), replacing the old `singleFork: true` + `maxForks: 1`.
 */
export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: true,
        environment: 'node',
        pool: 'forks',
        fileParallelism: false,
        include: ['test/integration/**/*.test.ts'],
        // FIRST: clones this worker's database before any test module reads its URL.
        setupFiles: ['@repo/test-db/vitest-worker-setup'],
        globalSetup: [path.resolve(__dirname, 'test/integration/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 60_000,
        teardownTimeout: 10_000
    }
});
