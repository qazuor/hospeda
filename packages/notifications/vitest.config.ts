import { defineConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
        sequence: { sequencer: DurationSequencer },
        include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 90,
                functions: 90,
                branches: 85,
                statements: 90
            },
            include: ['src/**/*.{ts,tsx}'],
            exclude: [
                '**/node_modules/**',
                '**/dist/**',
                '**/test/**',
                '**/*.d.ts',
                '**/*.config.*',
                '**/index.ts',
                // Pure type/interface declarations — no runtime to cover.
                '**/src/types/delivery.types.ts',
                '**/src/transports/email/email-transport.interface.ts'
            ]
        }
    }
});
