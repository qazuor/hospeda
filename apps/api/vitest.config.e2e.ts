import { resolve } from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for the nightly security tests.
 *
 * Collects `test/integration/security/**` only, which `e2e-nightly.yml` runs
 * directly: `vitest run --config vitest.config.e2e.ts test/integration/security`.
 * The rest of `test/integration/**` runs in the `test-integration` job of
 * `ci.yml` through `vitest.config.integration.ts`. The `test/e2e/**` test files
 * were retired by HOS-2804 (T-3.1); `test/e2e/setup/**` and `test/e2e/helpers/**`
 * stay because both configs load them.
 *
 * Environment variables are loaded by src/utils/env.ts, which loads the test
 * env file when NODE_ENV=test. The test-database setup file (loaded second by
 * `setupFiles` order, which is load-bearing) opens the singleton Postgres pool
 * and verifies schema presence via `assertSchemaReady`.
 *
 * ## Isolation contract
 *
 * The suite runs with `fileParallelism: false` (Vitest 4 replacement for the
 * removed `singleFork: true`), so test files execute SEQUENTIALLY in a single
 * forked worker. Files call `testDb.clean()` (TRUNCATE * CASCADE on the public
 * schema) between tests, so two files running at once against the same database
 * would wipe each other's in-flight data. Do NOT set fileParallelism to true.
 *
 * ## Timeouts
 *
 * `testTimeout: 30000` absorbs CI jitter. `hookTimeout: 30000` covers the longest
 * beforeAll seeding chains. `slowTestThreshold: 5000` flags any single test that
 * takes >5s so we can see drift early.
 */

export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: true,
        environment: 'node',
        env: {
            NODE_ENV: 'test'
        },
        setupFiles: [
            './test/helpers/block-mercadopago.setup.ts',
            './test/e2e/setup/env-setup.ts', // Load env vars FIRST
            './test/e2e/setup/test-database.ts'
        ],
        include: ['test/integration/security/**/*.test.ts'],
        // E2E tests can be slower, increase timeout
        testTimeout: 30000,
        hookTimeout: 30000,
        // Flag any single test that takes >5s in the verbose reporter.
        // Drift past this almost always means an unintended network call or
        // a stuck DB query — investigate, do not just bump the threshold.
        slowTestThreshold: 5000,
        reporters: ['verbose'],
        // Run tests sequentially to avoid database conflicts.
        // See the "Isolation contract" section in the file header.
        // Vitest 4 (HOS-28): `fileParallelism: false` (forces maxWorkers 1)
        // replaces the removed `poolOptions.forks.singleFork: true`.
        pool: 'forks',
        fileParallelism: false,
        // The whole suite runs in one long-lived fork (fileParallelism: false, the
        // Vitest 4 replacement for singleFork), so V8 heap use accumulates across
        // every test file. The default ~2 GB ceiling is exceeded partway through
        // (observed OOM after ~11 files), so raise it here to make the suite
        // reliably runnable without an external NODE_OPTIONS flag. This is a
        // ceiling bump, not a leak fix. (HOS-80 no longer covers this: its admin
        // OOM turned out to be a Radix focus-trap loop, not memory growth.)
        // Vitest 4 (HOS-28): execArgv moved from poolOptions.forks to top-level.
        execArgv: ['--max-old-space-size=8192'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                lines: 50,
                functions: 50,
                branches: 50,
                statements: 50
            },
            exclude: [
                'node_modules/',
                'dist/',
                'test/',
                '**/*.d.ts',
                '**/*.config.ts',
                'src/index.ts'
            ]
        }
    },
    resolve: {
        // Alias local src imports and @repo/* packages to their source directories.
        // The pnpm store may not hoist all transitive dependencies (e.g. @better-auth/core)
        // so we resolve @repo/* packages via source paths instead of built dist artifacts.
        alias: {
            '@': resolve(__dirname, './src'),
            '@repo/schemas': resolve(__dirname, '../../packages/schemas/src'),
            // Subpath aliases for @repo/db must be listed before the base alias
            // so Vite matches the more specific path first.
            '@repo/db/client': resolve(__dirname, '../../packages/db/src/client.ts'),
            '@repo/db/schemas/billing': resolve(
                __dirname,
                '../../packages/db/src/schemas/billing/index.ts'
            ),
            '@repo/db/schemas': resolve(__dirname, '../../packages/db/src/schemas/index.ts'),
            '@repo/db': resolve(__dirname, '../../packages/db/src'),
            '@repo/logger': resolve(__dirname, '../../packages/logger/src'),
            '@repo/utils': resolve(__dirname, '../../packages/utils/src'),
            '@repo/config': resolve(__dirname, '../../packages/config/src'),
            '@repo/service-core': resolve(__dirname, '../../packages/service-core/src'),
            '@repo/email': resolve(__dirname, '../../packages/email/src'),
            '@repo/notifications': resolve(__dirname, '../../packages/notifications/src'),
            '@repo/ai-core': resolve(__dirname, '../../packages/ai-core/src'),
            '@repo/feedback': resolve(__dirname, '../../packages/feedback/src'),
            '@repo/portal-routes': resolve(__dirname, '../../packages/portal-routes/src'),
            '@repo/help': resolve(__dirname, '../../packages/help/src'),
            '@repo/content-moderation': resolve(__dirname, '../../packages/content-moderation/src'),
            // Workaround for pnpm hoisting issue: the better-auth instance installed in
            // apps/api/node_modules does not carry @better-auth/core as a local sub-dependency.
            // Alias it explicitly to the canonical pnpm store location so Vite can resolve it.
            '@better-auth/core': resolve(
                __dirname,
                '../../node_modules/.pnpm/@better-auth+core@1.4.18_@better-auth+utils@0.3.0_@better-fetch+fetch@1.1.21_better-call@1.1._5kqvb5jwd4bes4w5eajzywfnli/node_modules/@better-auth/core'
            )
        }
    }
});
