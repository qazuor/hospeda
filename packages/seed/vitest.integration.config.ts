import path from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest configuration for `packages/seed` integration tests (HOS-25).
 *
 * Distinct from the unit-test config (`vitest.config.ts`):
 * - Runs ONLY the real-PostgreSQL data-migration tests: the
 *   `*.integration.test.ts` files under `test/data-migrations/` (migration
 *   runner, ledger, fkGuard, safeDelete, baselineStamp, billing-plans-port,
 *   lifecycle) plus everything under `test/integration/`.
 * - Wires `globalSetup` so the shared `@repo/test-db` template is ensured once
 *   per run, and the FIRST setupFile so each worker clones its own database
 *   (`hospeda_it_seed_<wt6>_<run4>_w<pool>`, HOS-2799 F5) and exports
 *   `HOSPEDA_DATABASE_URL` for the tests' own `new Pool(...)` bootstrap. The
 *   teardown drops this run's clones.
 * - Uses `pool: 'forks'` with workers (HOS-2799 T-5.4): 3 in CI, 2 locally. These
 *   tests commit real rows and clean up in `afterEach`/`afterAll` (no rollback
 *   isolation), which is safe now because each worker owns its database: files in
 *   different workers never share `seed_migrations` or catalog rows. Extra
 *   databases (scratch DBs, clones of the worker DB) take `runScopedDbName` with
 *   one base per file, so two workers never touch the same one. Rolling back to
 *   one worker is `HOSPEDA_TEST_MAX_WORKERS=1`.
 * - Bumps timeouts to absorb slower DB-bound assertions.
 *
 * The unit config excludes these same files, so nothing runs twice.
 */
export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: true,
        environment: 'node',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 2, configPath: import.meta.filename })
            .workers,
        pool: 'forks',
        include: ['test/integration/**/*.test.ts', 'test/data-migrations/**/*.integration.test.ts'],
        // FIRST: clones this worker's database before any test module reads its URL.
        setupFiles: ['@repo/test-db/vitest-worker-setup'],
        globalSetup: [path.resolve(__dirname, 'test/integration/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 120_000,
        teardownTimeout: 10_000
    }
});
