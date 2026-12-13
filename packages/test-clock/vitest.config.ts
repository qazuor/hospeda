import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

/**
 * Vitest project for @repo/test-clock.
 */
export default defineConfig({
    test: {
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        root: import.meta.dirname,
        include: ['test/**/*.test.ts'],
        globals: true,
        environment: 'node',
        pool: 'forks'
    }
});
