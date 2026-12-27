import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { DurationSequencer } from '../../vitest.duration-sequencer';
import { resolveStaticTestFiles, resolveTestWorkers } from '../../vitest.shared.config';
import {
    STATIC_EXTRA_FILES,
    STATIC_KEEP_IN_MAIN,
    STATIC_TEST_PATTERNS
} from './test/static-test-files';

// Pin NODE_ENV=test authoritatively for the whole run. A developer's
// apps/api/.env.local carries NODE_ENV=development, which src/utils/logger.ts and
// src/utils/env.ts eagerly dotenv-load at import time (during test collection).
// This config module is evaluated in Vitest's MAIN process before the `forks`
// pool spawns workers, so the workers inherit NODE_ENV=test at birth; the later
// dotenv loads run WITHOUT override and therefore cannot clobber it, and
// resolveEnvironment() (packages/media) resolves to 'test' locally as it already
// does in CI (no .env.local there).
//
// NOTE: this MUST be a direct process.env mutation, not the vitest `test.env`
// block. As of Vitest 4 (HOS-28), `test.env` writes ONLY to import.meta.env and
// no longer patches process.env, so the old `env: { NODE_ENV: 'test' }` block was
// an inert no-op for runtime helpers that read process.env.NODE_ENV.
process.env.NODE_ENV = 'test';

/** Never unit files: e2e and integration run with their own configs (vitest.config.e2e.ts). */
const UNIT_EXCLUDE = [
    'test/e2e/**/*.test.ts',
    'test/integration/**/*.test.ts',
    'node_modules/**'
] as const;

/** HOS-2799 T-7.6: the files of the `static` project, resolved once for both projects. */
const staticTestFiles = resolveStaticTestFiles({
    root: import.meta.dirname,
    patterns: STATIC_TEST_PATTERNS,
    ignore: UNIT_EXCLUDE,
    extraFiles: STATIC_EXTRA_FILES,
    keepInMain: STATIC_KEEP_IN_MAIN
});

export default defineConfig({
    cacheDir: resolve(import.meta.dirname, '../../.vite/api'),
    test: {
        globals: true,
        environment: 'node',
        // HOS-2799 T-7.6: `setupFiles`, `include` and `exclude` live in the `unit` project
        // below. Inline projects inherit this block and CONCATENATE arrays, so a root value
        // could not be removed for the `static` project.
        // Default 5s is too tight under parallel load (3 forks + concurrent monorepo
        // packages). A handful of tests cold-import and instantiate Hono apps. 15s held
        // until the suite grew (SPEC-156/165/177 + baseline-recovery); under CI load the
        // route-module-wiring tests (platform-settings-admin/public) now cold-import in
        // ~16s and intermittently tripped the 15s cap, failing shard 3. Bumped to 30s for
        // headroom; the real fix (cutting per-file cold-import cost) is tracked in SPEC-188.
        testTimeout: 30000,
        // Hooks get the same budget as tests. They did NOT before: vitest
        // defaults hookTimeout to 10000ms, so raising testTimeout above left
        // hooks on a 10s cap nobody chose, and any setup cost that lands in a
        // hook is measured against a limit three times tighter than the one
        // the test body gets.
        //
        // That gap produced a real, hard-to-read flake: a beforeEach that
        // dynamically imported the module under test paid ~9.4s of module
        // graph on its first call, sat 500ms under the cap, and crossed it on
        // a loaded runner — surfacing as "Hook timed out in 10000ms" with no
        // assertion and no stack in the code under test (PR #2817, shard 2/5).
        // The offending imports are being moved out of hooks, but the
        // asymmetry is worth closing on its own: the next expensive hook
        // should fail for being wrong, not for being budgeted differently.
        //
        // Cost of the change: a genuinely hung hook now takes 30s to fail
        // instead of 10s.
        hookTimeout: 30000,
        pool: 'forks',
        maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename })
            .workers,
        // HOS-2799 T-9.2: CI shards split by measured duration (test-durations/).
        sequence: { sequencer: DurationSequencer },
        // HOS-2799 T-7.6: `unit` is the suite as it always ran; `static` runs the
        // source-reading tests (`test/static-test-files.ts`) with NO setupFiles. `unit`
        // excludes exactly that resolved list, so each file runs once. Both run in the
        // same `test` task, so `--shard` still splits across them.
        projects: [
            {
                test: {
                    name: 'unit',
                    setupFiles: ['./test/setup.ts'],
                    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
                    exclude: [...UNIT_EXCLUDE, ...staticTestFiles]
                }
            },
            {
                test: {
                    name: 'static',
                    include: [...staticTestFiles]
                }
            }
        ],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                // The api suite mocks route handlers and middleware via
                // vi.spyOn, which leaves v8 reporting fewer covered
                // functions and branches than line coverage suggests.
                // Lines and statements stay at 75% because they reflect
                // real execution; functions/branches land near the
                // observed ceiling of 60-65% on a clean run.
                lines: 75,
                functions: 60,
                branches: 60,
                statements: 75
            },
            exclude: [
                '**/node_modules/**',
                '**/dist/**',
                '**/test/**',
                '**/*.d.ts',
                '**/*.config.ts',
                '**/src/index.ts'
            ]
        }
    },
    resolve: {
        alias: {
            '@': resolve(import.meta.dirname, './src'),
            '@repo/schemas': resolve(import.meta.dirname, '../../packages/schemas/src'),
            // Subpath aliases for @repo/db must be listed before the base alias
            // so Vite matches the more specific path first.
            '@repo/db/client': resolve(import.meta.dirname, '../../packages/db/src/client.ts'),
            '@repo/db/schemas/billing': resolve(
                import.meta.dirname,
                '../../packages/db/src/schemas/billing/index.ts'
            ),
            '@repo/db/schemas': resolve(
                import.meta.dirname,
                '../../packages/db/src/schemas/index.ts'
            ),
            '@repo/db': resolve(import.meta.dirname, '../../packages/db/src'),
            '@repo/logger': resolve(import.meta.dirname, '../../packages/logger/src'),
            '@repo/portal-routes': resolve(import.meta.dirname, '../../packages/portal-routes/src'),
            '@repo/help': resolve(import.meta.dirname, '../../packages/help/src'),
            '@repo/utils': resolve(import.meta.dirname, '../../packages/utils/src'),
            '@repo/config': resolve(import.meta.dirname, '../../packages/config/src'),
            '@repo/service-core/types': resolve(
                import.meta.dirname,
                '../../packages/service-core/src/types/index.ts'
            ),
            '@repo/service-core': resolve(import.meta.dirname, '../../packages/service-core/src'),
            // HOS-1352 B1: the contract package resolved from
            // source, like the other @repo/* packages, so no stale dist leaks in.
            '@repo/billing-verticals-contract': resolve(
                import.meta.dirname,
                '../../packages/billing-verticals-contract/src'
            ),
            '@repo/verticals': resolve(import.meta.dirname, '../../packages/verticals/src'),
            // Test-only package (the adjustable clock): devDependency, never src.
            '@repo/test-clock': resolve(import.meta.dirname, '../../packages/test-clock/src'),
            '@repo/notifications': resolve(import.meta.dirname, '../../packages/notifications/src'),
            '@repo/email': resolve(import.meta.dirname, '../../packages/email/src'),
            // SPEC-187: alias content-moderation so unit tests of files in the
            // entitlement-filter chain (e.g. entitlement-filter-strip.test.ts
            // importing stripMarkdown) can resolve the transitive import in
            // service-core's message.service.ts without needing the package's
            // dist/ to be built. Mirrors the pattern used for the other
            // @repo/* packages above.
            '@repo/content-moderation': resolve(
                import.meta.dirname,
                '../../packages/content-moderation/src'
            ),
            // Pre-existing: ai-core has the same dist-required problem; without
            // this alias, every test that transitively imports
            // `apps/api/src/utils/ai-error-mapper.ts` (e.g. platform-settings
            // routes under SPEC-156) fails to load.
            '@repo/ai-core': resolve(import.meta.dirname, '../../packages/ai-core/src'),
            // Subpath aliases for @repo/feedback must be listed before the base alias
            // so Vite matches the more specific path first.
            '@repo/feedback/schemas': resolve(
                import.meta.dirname,
                '../../packages/feedback/src/schemas/index.ts'
            ),
            '@repo/feedback': resolve(import.meta.dirname, '../../packages/feedback/src'),
            // Subpath aliases for @repo/media must be listed before the base alias
            // so Vite matches the more specific path first.
            '@repo/media/server': resolve(
                import.meta.dirname,
                '../../packages/media/src/server/index.ts'
            ),
            '@repo/media': resolve(import.meta.dirname, '../../packages/media/src'),
            // Workaround for pnpm hoisting issue: the better-auth instance installed in
            // apps/api/node_modules does not carry @better-auth/core as a local sub-dependency.
            // Alias it explicitly to the canonical pnpm store location so Vite can resolve it.
            '@better-auth/core': resolve(
                import.meta.dirname,
                '../../node_modules/.pnpm/@better-auth+core@1.4.18_@better-auth+utils@0.3.0_@better-fetch+fetch@1.1.21_better-call@1.1._5kqvb5jwd4bes4w5eajzywfnli/node_modules/@better-auth/core'
            )
        }
    }
});
