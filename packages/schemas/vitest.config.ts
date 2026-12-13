import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';

export default defineConfig({
    resolve: {
        alias: {
            '@repo/feedback/schemas': path.resolve(__dirname, '../feedback/src/schemas/index.ts')
        }
    },
    test: {
        globals: true,
        environment: 'node',
        setupFiles: ['./test/setup.ts'],
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
        sequence: { sequencer: DurationSequencer },
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 90,
                functions: 70,
                branches: 85,
                statements: 90
            },
            exclude: [
                '**/node_modules/**',
                '**/dist/**',
                '**/test/**',
                '**/*.d.ts',
                '**/*.config.*',
                '**/index.ts', // Re-export files
                // Documentation-only example code (imports libs not in deps;
                // never exported or imported by production schemas).
                '**/docs/**',
                // Copy-paste scaffolding template for devs — not imported anywhere.
                'src/templates/**'
            ]
        }
    }
});
