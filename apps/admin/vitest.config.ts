import path from 'node:path';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig, mergeConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers, sharedTestConfig } from '../../vitest.shared.config';
import { DOM_TEST_FILES } from './test/dom-test-files';

export default mergeConfig(
    sharedTestConfig,
    defineConfig({
        cacheDir: path.resolve(import.meta.dirname, '../../.vite/admin'),
        plugins: [react(), tsconfigPaths()],
        test: {
            maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
                .workers,
            // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
            sequence: { sequencer: DurationSequencer },
            globals: true,
            // Same cap as apps/web: 5 s is not enough for a full form on a loaded CI shard.
            testTimeout: 15_000,
            setupFiles: ['./test/setup.tsx'],
            // HOS-2809 T-8.2: logic-only `*.test.ts` files run in `node`, without
            // paying for jsdom; components and the listed DOM files run in jsdom.
            // `include`/`environment` live ONLY in the projects: inline projects
            // inherit this config and concatenate arrays, so a root `include`
            // would leak into both projects. Both run in the same `test` task,
            // so `--shard` still splits across them.
            projects: [
                {
                    test: {
                        name: 'unit-node',
                        environment: 'node',
                        include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
                        exclude: [...DOM_TEST_FILES]
                    }
                },
                {
                    test: {
                        name: 'unit-dom',
                        environment: 'jsdom',
                        include: ['test/**/*.test.tsx', 'src/**/*.test.tsx', ...DOM_TEST_FILES]
                    }
                }
            ],
            coverage: {
                provider: 'v8',
                reporter: ['text', 'json', 'html'],
                thresholds: {
                    // Most admin surfaces are TanStack Router route files
                    // and entity create/edit/view pages exercised through E2E
                    // and integration. The unit suite focuses on entity-list
                    // filters, tag management, hooks, and shared components,
                    // so the realistic floor is well below 70%.
                    lines: 50,
                    functions: 30,
                    branches: 55,
                    statements: 50
                },
                exclude: [
                    'node_modules/',
                    'dist/',
                    'test/',
                    '**/*.d.ts',
                    '**/*.config.*',
                    'src/routeTree.gen.ts',
                    '.output/',
                    '.tanstack/',
                    'public/',
                    // Build artifacts and bundled chunks: never source files
                    // even when sourcemaps point back into src.
                    '**/.output/**',
                    '**/chunks/**',
                    '**/_functions/**',
                    '**/static/assets/**',
                    'client-dist/',
                    // TanStack Router route files: thin route definitions
                    // that mostly delegate to entity-page components.
                    'src/routes/**'
                ]
            }
        }
    })
);
