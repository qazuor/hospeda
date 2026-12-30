import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';
import baseConfig from './vitest.config';

/**
 * Vitest configuration for the full centre-mark decode sweep (HOS-2803, T-2.2).
 *
 * Run with: `pnpm test:qr-sweep`. Reuses the unit config (aliases, setup, pool)
 * and replaces only what is collected: the one `*.sweep.ts` file the unit config
 * never picks up (it only includes `*.test.ts`). Kept off the unit suite because
 * the sweep takes ~100 s.
 *
 * The base config declares `test.projects` (`unit` and `static`, HOS-2799 T-7.6), and
 * vitest collects the projects and ignores a root `include`. So the base `projects` is
 * dropped here and the `unit` project's `setupFiles` are carried to the root: without
 * that, this config collected the whole api suite (1332 files in CI, unbuilt packages).
 * `test/static-guards/vitest-config-projects-override.guard.test.ts` pins this.
 */
export default defineConfig({
    ...baseConfig,
    test: {
        ...baseConfig.test,
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        projects: undefined,
        setupFiles: ['./test/helpers/block-mercadopago.setup.ts', './test/setup.ts'],
        include: ['test/utils/qr-center-logo.sweep.ts'],
        exclude: ['**/node_modules/**'],
        // The sweep file sets its own per-case budget; these are the generous caps
        // for the dedicated job, which does not share a runner with the unit shards.
        testTimeout: 300_000,
        hookTimeout: 300_000
    }
});
