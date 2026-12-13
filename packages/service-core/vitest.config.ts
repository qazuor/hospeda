import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';

export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: false,
        environment: 'node',
        pool: 'forks',
        // ci: 4 measured in HOS-2809 T-8.6: 10/10 green, median 899 s against 1027 s at 3
        // and 1196 s at 2 (flake-hunt runs 48950827460, 48943945988, 48947819885).
        maxWorkers: resolveTestWorkers({ ci: 4, local: 3, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
        sequence: { sequencer: DurationSequencer },
        include: ['test/**/*.test.ts'],
        // SPEC-080 real-DB integration tests live under
        // `test/integration/services/**` and run via `pnpm test:integration`
        // (see vitest.integration.config.ts). The other files under
        // `test/integration/*.test.ts` are mocked and stay in unit.
        exclude: ['**/node_modules/**', '**/dist/**', 'test/integration/services/**'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 88,
                functions: 88,
                branches: 82,
                statements: 88
            },
            // Measure production source only. Without an include, vitest v8
            // instruments docs/examples, test utilities/factories, and root
            // config files at 0%, masking real src coverage (SPEC-236).
            include: ['src/**/*.ts'],
            exclude: ['node_modules/', 'dist/', '**/*.d.ts', '**/*.config.*', '**/index.ts']
        }
    }
});
