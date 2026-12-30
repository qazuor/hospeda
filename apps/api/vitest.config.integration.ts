import { resolve } from 'node:path';
import tsconfigPaths from 'vite-tsconfig-paths';
import { configDefaults, defineConfig } from 'vitest/config';
import { IntegrationDurationSequencer } from '../../vitest.duration-sequencer';
import { resolveTestWorkers } from '../../vitest.shared.config';
import {
    API_INTEGRATION_EXCLUSIONS,
    API_INTEGRATION_INCLUDE
} from './test/integration/integration-suite';

/**
 * Vitest configuration for `apps/api`'s integration suite (HOS-247).
 *
 * Run with: `pnpm test:integration`.
 *
 * Scope is the whole `test/integration/**` tree minus the files listed, each
 * with its reason, in `test/integration/integration-suite.ts` (HOS-1891). Do
 * not add include globs or inline excludes here: edit that module, which the
 * coverage guard and the CI wiring tests read too.
 *
 * CORRECTION (HOS-715, 2026-08-21): this comment used to claim the other
 * ~243 files under `test/integration/**` (everything outside `ai/**`)
 * "already run as part of `test:e2e`" because `vitest.config.e2e.ts`'s
 * `include` also matches `test/integration/**`. That claim was FALSE in CI:
 * no workflow ever invokes `vitest.config.e2e.ts` against that glob — the
 * job named "E2E P0 Suite" runs the separate `hospeda-e2e` Playwright
 * package, not this Vitest config. Those ~243 files went unexecuted by any
 * CI job for ~6.5 months (since commit `1cfc7e8b6`, 2026-02-03, excluded them
 * from `vitest.config.ts`) and are independently broken (HOS-715: config
 * orphaning + stale mocks), not merely "duplicated elsewhere." Reviving them
 * is tracked as follow-up work, not covered by this file. That follow-up is
 * HOS-1891, which turned the include into the whole tree.
 *
 * Every file in this scope still exercises a real PostgreSQL database via the
 * `testDb` lifecycle hooks — `translate.test.ts` additionally `vi.mock`s
 * `@repo/db` for the service's own queries, but its `beforeAll`/`afterEach`
 * hooks still round-trip through `testDb`, so the ephemeral-DB override in
 * `global-setup.ts` protects it too.
 *
 * `globalSetup` (`./test/integration/global-setup.ts`) ensures the shared
 * `@repo/test-db` template on the CI Postgres service (or local Docker
 * Postgres), and the FIRST setupFile clones a disposable per-worker database
 * (`hospeda_it_api_<wt6>_<run4>_w<pool>`, HOS-2799 F5) and — critically —
 * overrides `process.env.HOSPEDA_DATABASE_URL` so `test-database.ts`'s `testDb`
 * singleton (used by the `beforeAll`/`afterEach`/`afterAll` hooks across the
 * suite) connects to that database instead of whatever `HOSPEDA_DATABASE_URL`
 * resolves to in the environment. See `global-setup.ts` for the full rationale.
 *
 * Wired into CI via the `test:integration` script in `package.json` — Turborepo
 * auto-discovers any package that declares a `test:integration` script and runs
 * it as part of the `test:integration` pipeline task (`turbo.json`), which the
 * `test-integration` CI job (`.github/workflows/ci.yml`) already invokes via
 * `pnpm test:integration`. No changes to `ci.yml` or `turbo.json` were needed.
 *
 * `pool: 'forks'` with workers (HOS-2799 T-5.5): 3 in CI, 2 locally. The files
 * call `testDb.clean()` (TRUNCATE ... CASCADE) between tests, which is why this
 * suite used to run serially on one shared database. Each worker now owns its
 * database and its logical Redis DB, so one worker's TRUNCATE can no longer wipe
 * another worker's rows; inside a worker, files still run one at a time.
 * Rolling back to one worker is `HOSPEDA_TEST_MAX_WORKERS=1`.
 */
export default defineConfig({
    plugins: [tsconfigPaths()],
    test: {
        globals: true,
        environment: 'node',
        env: {
            NODE_ENV: 'test',
            // The API builds Better Auth's trustedOrigins from these three, and the auth
            // tests send `origin: http://localhost:4321`. They are pinned HERE and not
            // in the CI step env (HOS-2802 T-1.2): all three are in turbo `globalEnv`, so
            // a value set on the step is hashed into every `#build` and the API legs
            // rebuilt the monorepo. `test.env` applies inside the workers, after turbo
            // hashed, and overrides whatever the workflow env (secrets, or the
            // `https://example.invalid` fallback on Dependabot runs) put there.
            // Nothing in `global-setup.ts` (main process) reads them.
            HOSPEDA_API_URL: 'http://localhost:3001',
            HOSPEDA_SITE_URL: 'http://localhost:4321',
            HOSPEDA_ADMIN_URL: 'http://localhost:3000'
        },
        setupFiles: [
            // FIRST of all (HOS-2799 F5): clones this worker's database and overwrites
            // HOSPEDA_DATABASE_URL / HOSPEDA_TEST_DATABASE_URL / HOSPEDA_TEST_REDIS_URL
            // before env-setup (dotenv never overrides a set variable) or testDb reads them.
            '@repo/test-db/vitest-worker-setup',
            // No test reaches the real Mercado Pago; before any app code loads.
            './test/helpers/block-mercadopago.setup.ts',
            './test/e2e/setup/env-setup.ts', // Load env vars next
            './test/e2e/setup/test-database.ts'
        ],
        // HOS-1891: the whole tree, minus the exclusions (each with its reason)
        // kept in test/integration/integration-suite.ts.
        include: [...API_INTEGRATION_INCLUDE],
        exclude: [
            ...configDefaults.exclude,
            ...API_INTEGRATION_EXCLUSIONS.map((exclusion) => exclusion.file)
        ],
        globalSetup: ['./test/integration/global-setup.ts'],
        testTimeout: 30000,
        hookTimeout: 30000,
        reporters: ['verbose'],
        // One database (and one logical Redis DB) per worker, cloned by the first
        // setupFile (HOS-2799 F5), so workers no longer share `testDb.clean()`.
        maxWorkers: resolveTestWorkers({ ci: 3, local: 2, configPath: import.meta.filename })
            .workers,
        pool: 'forks',
        // HOS-2799 T-9.2: CI shards split by measured duration
        // (test-durations/integration/); no data falls back to the hash split.
        sequence: { sequencer: IntegrationDurationSequencer },
        // Vitest 4 (HOS-28): execArgv moved from poolOptions.forks to top-level.
        // 4096 per worker (was 8192 with one worker): 3 workers x 8 GB would exceed
        // the CI runner's 16 GB (HOS-2799 T-5.5).
        execArgv: ['--max-old-space-size=4096']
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
            '@repo/verticals': resolve(__dirname, '../../packages/verticals/src'),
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
