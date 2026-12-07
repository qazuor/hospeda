import path from 'node:path';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig, mergeConfig } from 'vitest/config';
import { resolveTestWorkers, sharedTestConfig } from '../../vitest.shared.config';

export default mergeConfig(
    sharedTestConfig,
    defineConfig({
        cacheDir: path.resolve(import.meta.dirname, '../../.vite/admin'),
        plugins: [react(), tsconfigPaths()],
        test: {
            maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
                .workers,
            globals: true,
            environment: 'jsdom',
            setupFiles: ['./test/setup.tsx'],
            include: [
                'test/**/*.test.ts',
                'test/**/*.test.tsx',
                'src/**/*.test.ts',
                'src/**/*.test.tsx'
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
