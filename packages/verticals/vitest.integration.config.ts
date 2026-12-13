import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest configuration for the @repo/verticals integration tests: a real
 * PostgreSQL cloned per worker from the shared `@repo/test-db` template (built
 * once per migration hash with `db:migrate` and the extras carril), so it runs
 * in parallel with the other packages' integration suites and other worktrees.
 * `test/integration/global-setup.ts` ensures the template; the first setupFile
 * clones this worker's database.
 *
 * Runs with workers (HOS-2799 T-5.3): 3 in CI, 2 locally. Each worker owns its
 * database, and every test file opens its own `pg.Pool` against it, so files in
 * different workers share no rows, advisory locks or connections. Rolling back
 * to one worker is `HOSPEDA_TEST_MAX_WORKERS=1`.
 */
export default defineConfig({
    test: {
        maxWorkers: resolveTestWorkers({ ci: 3, local: 2, configPath: import.meta.filename })
            .workers,
        root: import.meta.dirname,
        globals: true,
        environment: 'node',
        pool: 'forks',
        include: ['test/integration/**/*.test.ts'],
        // FIRST: clones this worker's database before any test module reads its URL.
        setupFiles: ['@repo/test-db/vitest-worker-setup'],
        globalSetup: [path.resolve(import.meta.dirname, 'test/integration/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 120_000,
        teardownTimeout: 10_000
    }
});
