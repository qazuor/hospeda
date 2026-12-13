import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveStaticTestFiles, resolveTestWorkers } from '../../vitest.shared.config';
import { DOM_TEST_FILES } from './test/dom-test-files';
import {
    STATIC_EXTRA_FILES,
    STATIC_KEEP_IN_MAIN,
    STATIC_TEST_PATTERNS
} from './test/static-test-files';

// SPEC-111: Astro 6 + @astrojs/react 5 bring @vitejs/plugin-react 5 transitively.
// plugin-react v5 dropped auto resolve.dedupe for react/react-dom — combined
// with React 19 + Vitest this produces "Invalid hook call" because the test
// and component end up with distinct React instances. `getViteConfig` from
// astro/config re-injects plugin-react v5 internally even with a pnpm override,
// so we bypass it entirely and build a minimal Vite config sufficient for
// component tests in jsdom. Aliases mirror astro.config.mjs.
const rootDir = resolve(import.meta.dirname, '../../');

// HOS-2809 T-8.3: serialises the i18n catalog once per run; `test/setup.ts` loads a
// locale from it lazily instead of importing it in every file.
const MAIN_GLOBAL_SETUP = ['./test/global-setup-i18n.ts'] as const;
const MAIN_SETUP_FILES = ['./test/setup.ts'] as const;

/** HOS-2799 T-7.6: the files of the `static` project, resolved once for all projects. */
const staticTestFiles = resolveStaticTestFiles({
    root: import.meta.dirname,
    patterns: STATIC_TEST_PATTERNS,
    // A DOM file needs jsdom and the setup: it stays in `unit-dom` even when named as a guard.
    ignore: DOM_TEST_FILES,
    extraFiles: STATIC_EXTRA_FILES,
    keepInMain: STATIC_KEEP_IN_MAIN
});

export default defineConfig({
    cacheDir: resolve(import.meta.dirname, '../../.vite/web'),
    plugins: [react()],
    resolve: {
        dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
        alias: {
            // Astro virtual modules: provide minimal stubs so React island
            // tests that import view-transitions helpers don't fail to resolve.
            'astro:transitions/client': resolve(
                import.meta.dirname,
                'test/stubs/astro-transitions-client.ts'
            ),
            // Real virtual module provided by Astro's vite plugins at
            // build/dev time — stubbed so `src/middleware.ts` can be
            // imported and its `onRequest` exercised directly in tests
            // (see `test/middleware.test.ts`).
            'astro:middleware': resolve(import.meta.dirname, 'test/stubs/astro-middleware.ts'),
            // Same story for `getImage`, which `hero-images.ts` uses to build
            // the hero srcsets. The stub emits deterministic `/_image/?...`
            // URLs so the generated candidate strings can be asserted on.
            'astro:assets': resolve(import.meta.dirname, 'test/stubs/astro-assets.ts'),
            '@': resolve(import.meta.dirname, 'src'),
            '@repo/config': resolve(rootDir, 'packages/config/src'),
            '@repo/icons': resolve(rootDir, 'packages/icons/src'),
            '@repo/utils': resolve(rootDir, 'packages/utils/src'),
            '@repo/logger': resolve(rootDir, 'packages/logger/src'),
            '@repo/i18n': resolve(rootDir, 'packages/i18n/src'),
            '@repo/schemas': resolve(rootDir, 'packages/schemas/src'),
            '@repo/help': resolve(rootDir, 'packages/help/src'),
            '@repo/portal-routes': resolve(rootDir, 'packages/portal-routes/src'),
            '@repo/service-core': resolve(rootDir, 'packages/service-core/src'),
            '@repo/media': resolve(rootDir, 'packages/media/src'),
            // SPEC-187: pre-existing workspace-build fix. The `@repo/feedback`
            // subpath is missing from this config; without it, every test that
            // transitively imports `packages/schemas/src/feedback.ts` (which
            // re-exports from `@repo/feedback/schemas`) fails to load. Mirror
            // the api vitest.config.ts pattern.
            '@repo/feedback/schemas': resolve(rootDir, 'packages/feedback/src/schemas'),
            '@repo/feedback': resolve(rootDir, 'packages/feedback/src')
        }
    },
    optimizeDeps: {
        include: [
            'react',
            'react-dom',
            'react-dom/client',
            'react/jsx-runtime',
            'react/jsx-dev-runtime'
        ]
    },
    test: {
        globals: true,
        // HOS-2799 T-7.6: `globalSetup` and `setupFiles` live in the two main projects
        // below, not here. Inline projects inherit this block and CONCATENATE arrays, so
        // a root value could not be removed for the `static` project.
        // SPEC-131: provide dummy API + site URLs so validateWebEnv() succeeds in jsdom
        // tests. Without these, apiClient.request() throws before reaching fetch() —
        // bypassing vi.stubGlobal('fetch', ...) mocks and producing incorrect error state
        // instead of the intended loading / success state the tests assert on.
        env: {
            PUBLIC_API_URL: 'http://localhost:3001',
            PUBLIC_SITE_URL: 'http://localhost:4321',
            // Now always-required by serverEnvSchema (env hardening).
            HOSPEDA_REVALIDATION_SECRET: 'test-revalidation-secret-at-least-32-characters-long',
            HOSPEDA_ADMIN_URL: 'http://localhost:3000'
        },
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
        sequence: { sequencer: DurationSequencer },
        testTimeout: 15000,
        css: {
            // HOS-369 W3-5: `?url` imports are asset references, not style
            // dependencies (see `src/lib/ensure-stylesheet.ts`) — let Vite
            // actually process them so tests can assert on the real resolved
            // href, instead of the empty-string stub Vitest returns for CSS
            // ids excluded from processing.
            include: [/\.css\?url$/],
            modules: {
                classNameStrategy: 'non-scoped'
            }
        },
        // HOS-2809 T-8.2: logic-only `*.test.ts` files run in `node`, without
        // paying for jsdom; components and the listed DOM files run in jsdom.
        // `include`/`environment` live ONLY in the projects: inline projects
        // inherit this config and concatenate arrays, so a root `include` would
        // leak into both projects. Both run in the same `test` task, so
        // `--shard` still splits across them.
        //
        // HOS-2799 T-7.6: a third project, `static`, runs the source-reading tests
        // (`test/static-test-files.ts`) in `node` with NO setupFiles and no globalSetup.
        // `unit-node` excludes exactly that resolved list, so each file runs once.
        projects: [
            {
                test: {
                    name: 'unit-node',
                    environment: 'node',
                    globalSetup: [...MAIN_GLOBAL_SETUP],
                    setupFiles: [...MAIN_SETUP_FILES],
                    include: ['test/**/*.test.ts', 'src/**/*.test.ts', 'integrations/**/*.test.ts'],
                    exclude: [...DOM_TEST_FILES, ...staticTestFiles]
                }
            },
            {
                test: {
                    name: 'unit-dom',
                    environment: 'jsdom',
                    globalSetup: [...MAIN_GLOBAL_SETUP],
                    setupFiles: [...MAIN_SETUP_FILES],
                    include: ['test/**/*.test.tsx', 'src/**/*.test.tsx', ...DOM_TEST_FILES]
                }
            },
            {
                test: {
                    name: 'static',
                    environment: 'node',
                    include: [...staticTestFiles]
                }
            }
        ],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 55,
                functions: 60,
                branches: 70,
                statements: 55
            },
            exclude: [
                'node_modules/',
                'dist/',
                'test/',
                '**/*.d.ts',
                '**/*.config.*',
                '.astro/',
                'public/',
                '**/*.astro.mjs',
                '**/*.mjs',
                '**/*.js',
                '**/chunks/**',
                '**/pages/**',
                '**/server/**',
                '**/client/**',
                '**/_astro/**',
                '**/_functions/**',
                '**/*.astro',
                'src/layouts/',
                '**/skeletons/',
                'src/data/types.ts',
                'src/data/types-ui.ts',
                'src/lib/api/types.ts',
                'src/lib/listing-summary/summary.types.ts',
                'src/lib/api/index.ts',
                'src/lib/listing-summary/index.ts',
                'src/lib/api/endpoints.ts',
                'src/lib/api/endpoints-protected.ts',
                'src/lib/auth-client.ts',
                'src/lib/cookie-consent.ts',
                'src/lib/accommodation-card-utils.ts',
                'src/lib/icon-map.ts',
                'src/scripts/dom-helpers.ts',
                'src/data/available-features.ts'
            ]
        }
    }
});
