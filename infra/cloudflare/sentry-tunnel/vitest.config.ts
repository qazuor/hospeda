import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../../vitest.shared.config';

/**
 * Isolated Vitest config for the Sentry tunnel Worker.
 *
 * Kept local (not inheriting the repo-root config) so the Worker test runs in a
 * plain Node environment and is scoped to this package only.
 */
export default defineConfig({
    test: {
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        environment: 'node',
        include: ['**/*.test.ts'],
        globals: false
    }
});
