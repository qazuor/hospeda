import path from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';
import { IntegrationDurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest configuration for `packages/service-core` integration tests
 * (SPEC-080).
 *
 * - Picks up real-DB tests under `test/integration/services/**` only — the
 *   existing files at `test/integration/*.test.ts` are mocked and stay in
 *   the unit suite.
 * - Each worker clones its own database from the shared `@repo/test-db`
 *   template (`hospeda_it_sc_<wt6>_<run4>_w<pool>`, HOS-2799 F5): the
 *   globalSetup ensures the template, the first setupFile clones, the teardown
 *   drops this run's clones. Names are namespaced per worktree and run, so no
 *   other suite or worktree can drop them. A worker runs one file at a time
 *   on its own database, so files never need to serialize against each other
 *   (the old `sweep-serial-setup.ts` advisory locks were removed, T-5.6).
 * - Declares which sources `--coverage` measures (HOS-1960). Coverage is OFF by
 *   default and only turned on by `test:integration:coverage`, which CI runs on
 *   PRs to `main`: the real-DB suite is what exercises most of
 *   `services/billing/**`, and the unit run alone measures it at ~72%.
 * - Uses `pool: 'forks'` with `maxWorkers` from the helper (CI 3, local 2) so
 *   files run in parallel; each test wraps its body in a rollback-isolated transaction. (Vitest 4 / HOS-28:
 *   the old `poolOptions.forks.maxForks` is now top-level `maxWorkers`, and the
 *   default `singleFork: false` no longer needs to be stated.)
 */
export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: false,
        environment: 'node',
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 2, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration
        // (test-durations/integration/); no data falls back to the hash split.
        sequence: { sequencer: IntegrationDurationSequencer },
        include: ['test/integration/services/**/*.test.ts'],
        setupFiles: [
            // FIRST: clones this worker's database before any test module reads its URL.
            '@repo/test-db/vitest-worker-setup',
            path.resolve(__dirname, 'test/integration/services/require-db-setup.ts')
        ],
        globalSetup: [path.resolve(__dirname, 'test/integration/services/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 60_000,
        teardownTimeout: 10_000,
        coverage: {
            provider: 'v8',
            // `json` only: the merged gate (scripts/ci/merge-coverage.mjs) reads
            // coverage-final.json and regenerates the summary itself.
            reporter: ['json'],
            // Same source set and exclusions as vitest.config.ts so both runs
            // describe identical statement maps and merge hit-for-hit.
            include: ['src/**/*.ts'],
            exclude: ['**/dist/**', '**/*.d.ts', '**/*.config.*', '**/index.ts']
        }
    }
});
