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
 * The `include` is replaced, not merged: a merge would concatenate the arrays and
 * pull the whole unit suite back in.
 */
export default defineConfig({
    ...baseConfig,
    test: {
        ...baseConfig.test,
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        include: ['test/utils/qr-center-logo.sweep.ts'],
        exclude: ['**/node_modules/**'],
        // The sweep file sets its own per-case budget; these are the generous caps
        // for the dedicated job, which does not share a runner with the unit shards.
        testTimeout: 300_000,
        hookTimeout: 300_000
    }
});
