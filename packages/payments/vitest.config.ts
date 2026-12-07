import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest project for @repo/payments.
 */
export default defineConfig({
    test: {
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        root: import.meta.dirname,
        include: ['test/**/*.test.ts'],
        globals: true,
        environment: 'node',
        pool: 'forks',
        testTimeout: 30_000
    }
});
