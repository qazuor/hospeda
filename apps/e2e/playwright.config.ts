import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for Hospeda E2E suite (SPEC-092).
 *
 * Workers and retries are tuned per environment:
 *  - PR runs (E2E_MODE=pr):       4 workers, 1 retry, ~5-6 min target
 *  - Nightly runs (E2E_MODE=nightly): 2 workers, 2 retries, ~30 min target
 *  - Local dev (default):          1 worker, 0 retries (faster feedback)
 *
 * Trace, screenshot, and video are captured on first retry only — keeps
 * artifact storage bounded while still giving full forensics on flakes.
 */

const mode = process.env.E2E_MODE ?? 'local';
const isPR = mode === 'pr';
const isNightly = mode === 'nightly';
const isCI = isPR || isNightly;

// Default URLs derived from apps/e2e/.env.e2e E2E dedicated ports.
// Override via env vars if running against a different port.
/** Shared web origin for browser tests and their fixtures. */
export const WEB_BASE_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:18321';
/** Admin origin used by the Playwright server and browser specs. */
export const ADMIN_BASE_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';
/** API origin used by the Playwright server and browser specs. */
export const API_BASE_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:18001';

/**
 * Belt-and-braces half of the CI Cloudinary cost guard (HOS-1144).
 *
 * The primary fix rewrites remote media URLs to a local placeholder at
 * RESOLUTION time (`@repo/media`'s `getMediaUrl` / `isLocalMediaPlaceholderMode`,
 * plus `apps/web/src/lib/media.ts`). This is the second layer: if any URL ever
 * escapes that rewrite — a client island that never saw `process.env`, a new
 * component, a hardcoded string — Chromium must still be unable to reach
 * Cloudinary.
 *
 * Read straight from `process.env` on purpose: `apps/e2e` does not depend on
 * `@repo/media`, and a Playwright config is exactly where a raw env read is
 * legitimate. The name is the one canonicalised as
 * `LOCAL_MEDIA_PLACEHOLDERS_ENV_VAR` in
 * `packages/media/src/local-media-placeholders.ts`;
 * `scripts/check-local-media-placeholders.sh` fails CI if the two drift apart.
 */
const useLocalMediaPlaceholders = (() => {
    const raw = process.env.HOSPEDA_USE_LOCAL_MEDIA_PLACEHOLDERS?.trim().toLowerCase() ?? '';
    return raw === 'true' || raw === '1';
})();

/**
 * Chromium flags that make `res.cloudinary.com` unresolvable for the whole
 * browser — every page, every context, every worker, with no per-spec wiring a
 * test could forget. `~NOTFOUND` fails DNS outright, so the request dies before
 * a socket is opened.
 *
 * Empty when the mode is off, so local runs still render real photographs.
 */
const cloudinaryBlockArgs: readonly string[] = useLocalMediaPlaceholders
    ? ['--host-resolver-rules=MAP res.cloudinary.com ~NOTFOUND']
    : [];

// Repo root: two levels above apps/e2e/playwright.config.ts.
// All `pnpm --filter` commands need cwd = repo root to resolve the workspace.
// ESM-safe: use import.meta.url instead of __dirname (package type is "module").
const REPO_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../');

export default defineConfig({
    testDir: './tests',
    // Load specs through tsconfig.playwright.json, which clears the inherited
    // `@repo/* -> packages/*/src` path mappings (tsconfig `paths` replace, not
    // merge). Without this, Playwright honors those mappings and loads
    // `@repo/service-core` SOURCE, tripping its babel transform on TS `declare`
    // fields. With paths empty, `@repo/*` resolves to built dist (plain JS).
    tsconfig: './tsconfig.playwright.json',
    fullyParallel: true,
    forbidOnly: isCI,
    workers: isPR ? 4 : isNightly ? 2 : 1,
    retries: isPR ? 1 : isNightly ? 2 : 0,
    timeout: 90_000,
    expect: { timeout: 10_000 },
    reporter: isCI
        ? [
              ['html', { open: 'never', outputFolder: 'playwright-report' }],
              ['json', { outputFile: 'playwright-report/results.json' }],
              ['github']
          ]
        : [['html', { open: 'on-failure', outputFolder: 'playwright-report' }], ['list']],
    use: {
        baseURL: WEB_BASE_URL,
        // HOS-1144 — see `cloudinaryBlockArgs` above. No-op when the mode is off.
        launchOptions: { args: [...cloudinaryBlockArgs] },
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        video: 'on-first-retry',
        actionTimeout: 15_000,
        navigationTimeout: 30_000
    },
    outputDir: 'test-results',

    /**
     * webServer: boot all three apps before the test run.
     *
     * - reuseExistingServer: reuse locally (faster iteration), always start fresh in CI.
     * - cwd: repo root so `pnpm --filter` resolves the workspace correctly.
     * - timeout: 120 s — apps need DB connections and env validation on startup.
     * - stdout/stderr piped so boot failures are visible in Playwright output.
     */
    webServer: [
        {
            // API — Hono server, built artifact at apps/api/dist/index.js
            // Rate limiting is disabled in E2E to avoid 429s from parallel
            // test workers all hitting the same localhost IP bucket.
            //
            // reuseExistingServer: true — Playwright never terminates a reused
            // server. The API must be pre-started externally (via wt:up or the
            // CI pipeline) with the correct env (E2E DB URL + rate-limit flags).
            // In CI the pipeline starts the API before invoking Playwright so
            // reuseExistingServer:true is always safe there too.
            command: 'pnpm --filter hospeda-api start',
            url: `${API_BASE_URL}/health`,
            reuseExistingServer: true,
            cwd: REPO_ROOT,
            timeout: 120_000,
            stdout: 'pipe',
            stderr: 'pipe',
            env: {
                // Use the E2E database so fixtures and API share the same data.
                HOSPEDA_DATABASE_URL:
                    process.env.HOSPEDA_E2E_DATABASE_URL ??
                    process.env.HOSPEDA_DATABASE_URL ??
                    'postgresql://hospeda_user:hospeda_pass@localhost:15433/hospeda_e2e',
                // Pin the API to the fixed E2E port and trusted origins.
                // `pnpm --filter hospeda-api start` runs the production build, which
                // derives Better Auth `trustedOrigins` + Hono CORS from these env
                // vars (parseTrustedOrigins in apps/api/src/lib/auth-trusted-origins.ts).
                // Without pinning them here the API inherits apps/api/.env.local, whose
                // values point at worktree-isolated dev ports — so the suite's fixed
                // origins get rejected with 403 INVALID_ORIGIN.
                // CI already injects these as job-level env; this mirrors that locally.
                // Ports are defined in apps/e2e/.env.e2e (SSOT).
                API_PORT: '18001',
                HOSPEDA_SITE_URL: WEB_BASE_URL,
                HOSPEDA_ADMIN_URL: ADMIN_BASE_URL,
                API_CORS_ORIGINS: `${WEB_BASE_URL},${ADMIN_BASE_URL}`,
                // Disable all rate-limit tiers. Parallel workers all come from
                // 127.0.0.1 and would fill the auth bucket after a handful of
                // sign-ups otherwise. These flags are read by getRateLimitConfig()
                // on every request (no startup cache), so disabling them here fully
                // disables enforcement regardless of NODE_ENV.
                // NOTE: the API parses these with z.coerce.boolean() === Boolean(str),
                // so ANY non-empty string (even 'false') is TRUE. The empty string is
                // the only value that coerces to false → OFF. Do NOT set these to 'false'.
                //
                // HOS-2803 T-2.7: the list must name EVERY configurable tier.
                // `protected` (HOS-186) and `auth-session-read` were added
                // after it and stayed on: the `protected` bucket (2000 req per
                // fixed 15-min window, per IP) lives in the job's Redis, so the
                // P0 step and the visual step that follows it fill ONE bucket.
                // When a window boundary did not fall between them, the visual
                // step got 429s mid-run: the dashboard stats showed "Reintentar"
                // and the failed tour-progress read started the welcome tour,
                // whose overlay then covered the drawer trigger.
                API_RATE_LIMIT_ENABLED: '',
                API_RATE_LIMIT_AUTH_ENABLED: '',
                API_RATE_LIMIT_AUTH_SESSION_READ_ENABLED: '',
                API_RATE_LIMIT_PUBLIC_ENABLED: '',
                API_RATE_LIMIT_ADMIN_ENABLED: '',
                API_RATE_LIMIT_PROTECTED_ENABLED: '',
                API_RATE_LIMIT_WEBHOOK_ENABLED: '',
                // TEST:B3:43 (HOS-1511): the built API must use the fake provider
                // server and its file-backed adjustable clock from the spec helper.
                HOSPEDA_MERCADO_PAGO_API_BASE_URL: 'http://127.0.0.1:18090',
                // TEST:B3:35 (HOS-1526): align receiver signature verification with the fake provider.
                HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET:
                    process.env.HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET || 'e2e-webhook-secret',
                HOSPEDA_E2E_CLOCK_FILE: path.join(
                    REPO_ROOT,
                    'apps/e2e/test-results/fake-provider-clock.json'
                ),
                // TEST:V4:23 (HOS-1449): only the outbox sender uses this local capture URL.
                HOSPEDA_E2E_MAIL_CAPTURE_URL: 'http://127.0.0.1:18091'
            }
        },
        {
            // Web — Astro SSR preview server, port 4321.
            // reuseExistingServer: true always — Playwright never terminates a
            // server it reused (only ones it started). The CI runner pre-starts
            // the web server before invoking Playwright so this is always safe.
            // In local dev the server is managed by `wt:up` or manually.
            command: 'pnpm --filter hospeda-web preview --port 18321',
            url: WEB_BASE_URL,
            reuseExistingServer: true,
            cwd: REPO_ROOT,
            timeout: 120_000,
            stdout: 'pipe',
            stderr: 'pipe'
        },
        {
            // Admin — TanStack Start server, built artifact at apps/admin/.output/server/index.mjs
            // reuseExistingServer: true always — same rationale as the web server above.
            // The Nitro node-server reads PORT from the environment (defaults to 3000);
            // pin it to the dedicated E2E admin port so the health-check URL matches.
            command: 'pnpm --filter admin start',
            url: `${ADMIN_BASE_URL}/healthz`,
            reuseExistingServer: true,
            cwd: REPO_ROOT,
            timeout: 120_000,
            stdout: 'pipe',
            stderr: 'pipe',
            env: { PORT: '18000' }
        }
    ],

    /**
     * ONE project, deliberately (HOS-431).
     *
     * There used to be two — `chromium-web` and `chromium-admin` — differing
     * only in `baseURL`. A project's `baseURL` does nothing unless a spec
     * navigates relative to it, and **no spec in this suite does**: every one
     * builds an absolute URL from `WEB_URL` / `ADMIN_URL` (verified across all
     * 67 spec files — zero `page.goto('/…')`, zero uses of the `baseURL`
     * fixture). The two projects were therefore identical, and Playwright ran
     * every spec twice.
     *
     * That was not merely wasteful, it was corrupting. The duplicate runs hit
     * the SAME e2e database concurrently (`fullyParallel` + 4 workers), so a
     * spec raced ITSELF on the same rows. `listing-owner-03` is the worked example:
     * `beforeAll` reads the current venue type as "the original", the test
     * switches it to a hardcoded `BAR`, `afterAll` restores. Interleaved, copy B
     * reads copy A's `BAR` as its original, then tries to set `BAR` on a row
     * already holding it — no value change, so React's `onChange` never fires,
     * the form never goes dirty, and Save stays disabled until the assertion
     * times out. B's `afterAll` then writes `BAR` back as the "seeded" value.
     * The favourites specs failed the same way on a shared counter, reading 2,
     * 3 and 4 across attempts.
     *
     * So: do NOT re-add a second project to "cover admin". Admin coverage comes
     * from specs navigating to `ADMIN_URL` (see tests/admin, tests/security),
     * which this single project already runs. A second project would only
     * duplicate the suite onto the same database again. If relative navigation
     * is ever introduced, split the specs with `testMatch` FIRST, so the two
     * projects run disjoint sets rather than the same one twice.
     *
     * `use.baseURL` above stays at the web URL as the default for any future
     * relative navigation.
     *
     * `tests/visual/` is ignored here (HOS-2471): the visual-regression specs
     * must render in the pinned Playwright Docker image or their baselines
     * never match, so they only run through `playwright.visual.config.ts`
     * (`e2e:test:visual`). Without the ignore, `e2e:test` would shoot them
     * with the host browser and fail on font rendering alone.
     */
    projects: [
        {
            name: 'chromium',
            testIgnore: '**/visual/**',
            use: { ...devices['Desktop Chrome'], baseURL: WEB_BASE_URL }
        }
    ]
});
