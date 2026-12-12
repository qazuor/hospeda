import path from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for the @repo/verticals integration tests: a real
 * PostgreSQL cloned per worker from the shared `@repo/test-db` template (built
 * once per migration hash with `db:migrate` and the extras carril), so it runs
 * in parallel with the other packages' integration suites and other worktrees.
 * `test/integration/global-setup.ts` ensures the template; the first setupFile
 * clones this worker's database. Still serial (T-5.3 turns on workers).
 */
export default defineConfig({
    test: {
        root: import.meta.dirname,
        globals: true,
        environment: 'node',
        pool: 'forks',
        fileParallelism: false,
        include: ['test/integration/**/*.test.ts'],
        // FIRST: clones this worker's database before any test module reads its URL.
        setupFiles: ['@repo/test-db/vitest-worker-setup'],
        globalSetup: [path.resolve(import.meta.dirname, 'test/integration/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 120_000,
        teardownTimeout: 10_000
    }
});
