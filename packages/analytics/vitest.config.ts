import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        include: ['test/**/*.test.ts', 'src/**/*.test.ts']
    }
});
