import path from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';
import { IntegrationDurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest configuration for `packages/db` integration tests (SPEC-061).
 *
 * Distinct from the unit-test config:
 * - Runs ONLY against `test/integration/**` files (matches `*.test.ts` and
 *   `*.integration.test.ts`).
 * - Wires `globalSetup` so the shared `@repo/test-db` template is ensured once
 *   per run, and the FIRST setupFile so each worker clones its own database
 *   (`hospeda_it_db_<wt6>_<run4>_w<pool>`), dropped at teardown (HOS-2799 F5).
 * - Uses `pool: 'forks'` with workers (HOS-2799 T-5.4): 3 in CI, 2 locally. Each
 *   worker owns its database, so `withCleanSlate` (TRUNCATE) in one worker can no
 *   longer wipe rows another worker just committed (the FK 23503 failures that
 *   made this suite serial). Inside a worker, files still run one at a time.
 *   Scratch databases a test creates take `runScopedDbName`, one base per file.
 *   Rolling back to one worker is `HOSPEDA_TEST_MAX_WORKERS=1`.
 * - Bumps timeouts to absorb slower DB-bound assertions.
 */
export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: true,
        environment: 'node',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 2, configPath: import.meta.filename })
            .workers,
        pool: 'forks',
        // HOS-2799 T-9.2: inert while CI runs this suite unsharded (the `packages` leg);
        // ready if it is ever split. No data falls back to the hash split.
        sequence: { sequencer: IntegrationDurationSequencer },
        include: [
            'test/integration/**/*.test.ts',
            'test/models/direct-email/direct-email-group-columns.test.ts'
        ],
        // FIRST: clones this worker's database before any test module reads its URL.
        setupFiles: ['@repo/test-db/vitest-worker-setup'],
        globalSetup: [path.resolve(__dirname, 'test/integration/global-setup.ts')],
        testTimeout: 30_000,
        hookTimeout: 60_000,
        teardownTimeout: 10_000
    }
});
