import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { resolveTestWorkers } from '../../vitest.shared.config';

export default defineConfig({
    resolve: {
        alias: {
            '@repo/db': resolve(__dirname, '../db/src/index.ts'),
            '@repo/schemas': resolve(__dirname, '../schemas/src/index.ts')
        }
    },
    test: {
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        globals: true,
        environment: 'node',
        include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 90,
                functions: 90,
                branches: 90,
                statements: 90
            },
            include: ['src/**/*.ts'],
            exclude: ['dist/', 'test/', 'src/**/*.d.ts', '**/*.config.*']
        }
    }
});
