# HOS-2766: Sesiones separadas para la web y el panel de admin

## Progress: 85/92 tasks (92%)

**Average Complexity:** 2.1/3 (max) | **Total complexity:** 186
**Critical Path:** T-001 -> T-004 -> T-006 -> T-007 -> T-008 -> T-010 -> T-012 -> T-014 -> T-016 -> T-021 -> T-023 -> T-025 -> T-027 -> T-032 -> T-060 -> T-065 -> T-067 -> T-074 -> T-076 -> T-082 -> T-053 -> T-083 -> T-084 -> T-085 -> T-086 (25 steps, complexity 57)
**PRs:** PR1 refactor (no behaviour change) -> PR2 everything else (admin instance, surface, ban, seed, admin login UI, client/header/SSR, e2e, docs) per decision D-9.
**Blocking ops task:** T-017 (owner sets HOSPEDA_BETTER_AUTH_ADMIN_SECRET in Coolify before the PR2 deploy).

---

### Phase: Setup

#### PR1

- [x] **T-001** (complexity: 1, PR1) — Add auth-surface vocabulary to @repo/config
  - Files: packages/config/src/auth-surface.ts; packages/config/src/index.ts
  - AC: G-1 (foundation)
  - Tests: packages/config/src/\_\_tests\_\_/auth-surface.test.ts (constants + AUTH_SURFACES tuple)
  - Blocked by: none — Blocks: T-002, T-003, T-004, T-005, T-009, T-011, T-029

#### PR2

- [ ] **T-017** (complexity: 1, PR2) — OPS: owner sets HOSPEDA_BETTER_AUTH_ADMIN_SECRET in Coolify (api staging + prod)
  - Files: Coolify: hospeda-api-staging; Coolify: hospeda-api-prod
  - AC: AC-8, AC-12, R-4
  - Tests: verify via hops env-list api on both targets that the key exists, 44-char base64, differs between envs and from HOSPEDA_BETTER_AUTH_SECRET
  - Blocked by: T-016 — Blocks: T-053
- [x] **T-018** (complexity: 2, PR2) — Register HOSPEDA_BETTER_AUTH_ADMIN_SECRET in the env registry
  - Files: packages/config/src/env-registry.hospeda.ts; packages/config/generated/env-registry.json
  - AC: AC-8
  - Tests: packages/config/src/\_\_tests\_\_/env-registry.test.ts (entry shape, secret, apps:[api])
  - Blocked by: T-016 — Blocks: T-019, T-020
- [x] **T-019** (complexity: 3, PR2) — Validate the admin secret in env schemas (min 32, must differ from web)
  - Files: apps/api/src/utils/env-schema.ts; packages/config/src/env.ts
  - AC: AC-8
  - Tests: apps/api/test/utils/env-schema test: equal secrets, <32 chars, absent each fail naming the variable
  - Blocked by: T-018 — Blocks: T-027
- [x] **T-020** (complexity: 2, PR2) — Add the variable to the api example/test env files and the six workflows
  - Files: apps/api/.env.example; apps/api/.env.test; .github/workflows/ci.yml; .github/workflows/e2e-pr.yml; .github/workflows/e2e-nightly.yml; .github/workflows/e2e-local.self-hosted.yml; .github/workflows/lighthouse.yml; .github/workflows/a11y-sweep.yml
  - AC: AC-8, R-10
  - Tests: pnpm env:check:registry; grep shows the var wherever the web secret is set in workflows
  - Blocked by: T-018 — Blocks: T-082
- [x] **T-021** (complexity: 2, PR2) — Add surface column, CHECK and index to session.dbschema
  - Files: packages/db/src/schemas/user/session.dbschema.ts
  - AC: AC-5
  - Tests: packages/db schema test: default web, CHECK rejects other values, index exists
  - Blocked by: T-016 — Blocks: T-022, T-023
- [x] **T-022** (complexity: 1, PR2) — Generate and review the structural migration
  - Files: packages/db/src/migrations/*
  - AC: AC-5, AC-12
  - Tests: pnpm db:generate drift guard clean; migration on a scratch DB keeps existing rows as web
  - Blocked by: T-021 — Blocks: T-082

### Phase: Core

#### PR1

- [x] **T-002** (complexity: 2, PR1) — Extend auth-session-cookie with optional surface and admin prefixes
  - Files: packages/config/src/auth-session-cookie.ts
  - AC: AC-16
  - Tests: packages/config/src/\_\_tests\_\_/auth-session-cookie.test.ts (admin x 4 deployEnv; existing cases unchanged)
  - Blocked by: T-001 — Blocks: T-006, T-015, T-047
- [x] **T-003** (complexity: 1, PR1) — Point mcp-well-known AUTH_BASE_PATH at WEB_AUTH_BASE_PATH
  - Files: apps/api/src/lib/mcp-well-known.ts
  - AC: AC-4 (issuer unchanged)
  - Tests: existing MCP well-known tests green with no expectation change
  - Blocked by: T-001 — Blocks: T-012
- [x] **T-004** (complexity: 3, PR1) — Extract createSessionCreateBefore({ surface }) into auth-session-hooks.ts
  - Files: apps/api/src/lib/auth-session-hooks.ts; apps/api/src/lib/auth.ts
  - AC: AC-5 (prep)
  - Tests: apps/api/test/lib/auth-session-hooks.test.ts (deleted-account guard before eviction; authMethod written; cap behaviour unchanged, still blind to surface)
  - Blocked by: T-001 — Blocks: T-006, T-023
- [x] **T-005** (complexity: 2, PR1) — Extract user.create hooks into auth-user-hooks.ts
  - Files: apps/api/src/lib/auth-user-hooks.ts; apps/api/src/lib/auth.ts
  - AC: G-7
  - Tests: existing user-hook tests green, unchanged expectations
  - Blocked by: T-001 — Blocks: T-006
- [x] **T-006** (complexity: 3, PR1) — Create buildBaseAuthOptions in auth-base-options.ts
  - Files: apps/api/src/lib/auth-base-options.ts
  - AC: G-7
  - Tests: apps/api/test/lib/auth-base-options.test.ts (web values equal the current literal; no return-type annotation)
  - Blocked by: T-002, T-004, T-005 — Blocks: T-007, T-023
- [x] **T-007** (complexity: 3, PR1) — Recompose auth.ts (web) on top of the shared builder, under 500 lines
  - Files: apps/api/src/lib/auth.ts
  - AC: G-7, AC-4
  - Tests: pnpm typecheck api+admin+mobile (R-5 gate); existing auth tests unchanged and green
  - Blocked by: T-006 — Blocks: T-008, T-015
- [x] **T-008** (complexity: 1, PR1) — Add getAuthForSurface (web-only for now) in auth-instance.ts
  - Files: apps/api/src/lib/auth-instance.ts
  - AC: G-1 (prep)
  - Tests: apps/api/test/lib/auth-instance.test.ts (web returns getAuth())
  - Blocked by: T-007 — Blocks: T-010, T-016
- [x] **T-009** (complexity: 2, PR1) — Give auth-sandbox-guard a basePath argument
  - Files: apps/api/src/lib/auth-sandbox-guard.ts; apps/api/src/lib/auth.ts
  - AC: G-7
  - Tests: existing sandbox-account-guard tests green
  - Blocked by: T-001 — Blocks: T-012
- [x] **T-010** (complexity: 3, PR1) — Turn routes/auth/handler.ts into createBetterAuthRouter({ surface }) and mount web
  - Files: apps/api/src/routes/auth/handler.ts; apps/api/src/routes/index.ts
  - AC: G-7, AC-4
  - Tests: existing handler/lockout tests green, unchanged expectations
  - Blocked by: T-008 — Blocks: T-012, T-015, T-032
- [x] **T-011** (complexity: 2, PR1) — Replace hardcoded /api/auth literals with constants in middlewares
  - Files: apps/api/src/middlewares/rate-limit.ts; apps/api/src/middlewares/validation.ts; apps/api/src/middlewares/sandbox-account-guard.ts; apps/api/src/middlewares/cache.constants.ts
  - AC: AC-17 (prep)
  - Tests: existing rate-limit, validation, sandbox-account-guard and cache tests green
  - Blocked by: T-001 — Blocks: T-012, T-015, T-033, T-034
- [x] **T-012** (complexity: 3, PR1) — Write scripts/check-auth-base-path-literals.ts
  - Files: scripts/check-auth-base-path-literals.ts
  - AC: AC-17
  - Tests: scripts/\_\_tests\_\_/check-auth-base-path-literals.test.ts (next task)
  - Blocked by: T-010, T-011, T-003, T-009 — Blocks: T-013, T-014

#### PR2

- [x] **T-023** (complexity: 2, PR2) — Write surface in session hook, add BA additionalField, filter cap by surface
  - Files: apps/api/src/lib/auth-session-hooks.ts; apps/api/src/lib/auth-base-options.ts
  - AC: AC-5
  - Tests: apps/api/test/lib/auth-session-hooks.test.ts (cap filters by surface; surface+authMethod written)
  - Blocked by: T-021, T-004, T-006 — Blocks: T-025, T-027, T-046
- [x] **T-024** (complexity: 3, PR2) — Create createIsolatedRateLimitStorage in auth-rate-limit-storage.ts
  - Files: apps/api/src/lib/auth-rate-limit-storage.ts
  - AC: AC-11
  - Tests: apps/api/test/lib/auth-rate-limit-storage.test.ts (window, max, retryAfter, two storages share nothing)
  - Blocked by: T-016 — Blocks: T-027
- [x] **T-025** (complexity: 3, PR2) — Create createSessionSurfaceGuard plugin
  - Files: apps/api/src/lib/auth-session-surface-guard.ts
  - AC: AC-6
  - Tests: apps/api/test/lib/auth-session-surface-guard.test.ts (mismatch -> 401 SESSION_SURFACE_MISMATCH incl. get-session and sign-out; match passes)
  - Blocked by: T-023 — Blocks: T-027
- [x] **T-026** (complexity: 2, PR2) — Define ADMIN_AUTH_ALLOWED_PATHS and ADMIN_AUTH_DISABLED_PATHS
  - Files: apps/api/src/lib/auth-admin.ts
  - AC: AC-3, R-6
  - Tests: covered by the fail-closed test (p2_disabledtest)
  - Blocked by: T-016 — Blocks: T-027
- [x] **T-027** (complexity: 3, PR2) — Build buildAdminAuth/getAdminAuth/resetAdminAuth and wire getAuthForSurface admin
  - Files: apps/api/src/lib/auth-admin.ts; apps/api/src/lib/auth-instance.ts
  - AC: AC-3, AC-6, AC-7, AC-11
  - Tests: apps/api/test/lib/auth-admin.test.ts (builds without social/expo/MCP; disableSignUp; basePath; cookie prefix)
  - Blocked by: T-019, T-023, T-024, T-025, T-026 — Blocks: T-028, T-030, T-032, T-033, T-034
- [x] **T-029** (complexity: 2, PR2) — Implement resolveAuthSurface pure function
  - Files: apps/api/src/lib/auth-surface.ts
  - AC: AC-1, AC-3
  - Tests: apps/api/test/lib/auth-surface.test.ts (full 6.6 table: admin path with web header, case/space, unknown value, no header)
  - Blocked by: T-001 — Blocks: T-030
- [x] **T-030** (complexity: 3, PR2) — Make authMiddleware surface-aware and add authSurface binding
  - Files: apps/api/src/middlewares/auth.ts; apps/api/src/types.ts
  - AC: AC-1, AC-3, AC-6
  - Tests: apps/api/test/middlewares/auth.test.ts (admin path with web session -> guest; surface mismatch -> guest; header admin on protected route without admin session -> guest)
  - Blocked by: T-029, T-027 — Blocks: T-037, T-042
- [x] **T-031** (complexity: 2, PR2) — Extract isBanActive and add isUserAccessRefused
  - Files: apps/api/src/middlewares/active-user-lookup.ts; apps/api/src/lib/auth-deleted-user-guard.ts; apps/api/src/middlewares/auth.ts
  - AC: AC-9, R-8
  - Tests: apps/api/test/lib/auth-deleted-user-guard.test.ts (deleted, missing, active ban, expired ban, no ban); active-user-lookup tests green
  - Blocked by: T-016 — Blocks: T-037
- [x] **T-035** (complexity: 2, PR2) — Add UserBanInputSchema and UserBanResponseSchema
  - Files: packages/schemas/src/entities/user/user.ban.schema.ts; packages/schemas/src/entities/user/index.ts
  - AC: AC-10
  - Tests: packages/schemas test: reason 1-500, expiresAt optional ISO future, response shape
  - Blocked by: T-016 — Blocks: T-036
- [x] **T-036** (complexity: 3, PR2) — Implement UserService.banUser / unbanUser in user.ban.ts
  - Files: packages/service-core/src/services/user/user.ban.ts; packages/service-core/src/services/user/user.service.ts
  - AC: AC-9, AC-10
  - Tests: packages/service-core/test/services/user/user.ban.test.ts (permission, self-ban, idempotent, rollback when revokeUserSessions fails, unban keeps sessions)
  - Blocked by: T-035 — Blocks: T-037
- [x] **T-038** (complexity: 1, PR2) — Remove USER_BLOCK from CLIENT_MANAGER in the seed baseline
  - Files: packages/seed/src/required/rolePermissions.seed.ts
  - AC: AC-18
  - Tests: packages/seed/test/required/rolePermissions.seed.test.ts (CLIENT_MANAGER lacks USER_BLOCK; SUPER_ADMIN and ADMIN have it)
  - Blocked by: T-016 — Blocks: T-039, T-041
- [x] **T-039** (complexity: 2, PR2) — Generate the data-migration hos-2766-client-manager-no-user-block
  - Files: packages/seed/src/data-migrations/NNNN-hos-2766-client-manager-no-user-block.ts
  - AC: AC-18
  - Tests: packages/seed/test/data-migrations/NNNN-hos-2766-client-manager-no-user-block.test.ts (next task)
  - Blocked by: T-038 — Blocks: T-040
- [x] **T-054** (complexity: 2, PR2) — Create apps/admin/src/lib/api/admin-fetch.ts
  - Files: apps/admin/src/lib/api/admin-fetch.ts
  - AC: AC-1, AC-17
  - Tests: apps/admin/test/lib/api/admin-fetch.test.ts (credentials include, x-hospeda-surface admin, caller headers preserved)
  - Blocked by: T-032 — Blocks: T-055, T-056, T-059
- [x] **T-055** (complexity: 1, PR2) — Route fetchApi through adminFetch
  - Files: apps/admin/src/lib/api/client.ts
  - AC: AC-1
  - Tests: apps/admin/test/lib/api/client.test.ts
  - Blocked by: T-054 — Blocks: T-057, T-074
- [x] **T-056** (complexity: 3, PR2) — Move the six raw fetch calls onto adminFetch
  - Files: apps/admin/src/routes/auth/change-password.tsx; apps/admin/src/routes/_authed/account/security/change-password.tsx; apps/admin/src/routes/_authed/ai/-components/stream-chat.ts; apps/admin/src/features/accommodations/hooks/useAiTextImprove.ts; apps/admin/src/features/posts/components/AiPostGeneratePanel.tsx; apps/admin/src/hooks/use-media-upload.ts
  - AC: AC-1, AC-17
  - Tests: existing component/hook tests green; guard test next task
  - Blocked by: T-054 — Blocks: T-057, T-074
- [x] **T-058** (complexity: 1, PR2) — Point auth-client at ADMIN_AUTH_BASE_PATH and drop adminClient()
  - Files: apps/admin/src/lib/auth-client.ts
  - AC: AC-1
  - Tests: apps/admin/test/lib/auth-client.test.ts updated
  - Blocked by: T-032 — Blocks: T-065, T-067, T-073
- [x] **T-059** (complexity: 2, PR2) — Read the admin session in SSR via admin get-session with surface header
  - Files: apps/admin/src/lib/auth-session.ts
  - AC: AC-1, AC-19
  - Tests: apps/admin/test/lib/auth-session.test.ts updated
  - Blocked by: T-054 — Blocks: T-068, T-073
- [x] **T-060** (complexity: 3, PR2) — Change decideAuthedGuard to redirect-signin and redirect-forbidden shapes
  - Files: apps/admin/src/lib/authed-guard.ts
  - AC: AC-13, AC-19
  - Tests: apps/admin/test/lib/authed-guard.test.ts (new shapes; relative redirect preserved; no web href)
  - Blocked by: T-032 — Blocks: T-061, T-065, T-073
- [x] **T-061** (complexity: 1, PR2) — Translate redirect-forbidden in routes/_authed.tsx
  - Files: apps/admin/src/routes/_authed.tsx
  - AC: AC-19
  - Tests: covered by the authed-guard test and the AC-19 e2e
  - Blocked by: T-060 — Blocks: T-068, T-076
- [x] **T-062** (complexity: 3, PR2) — Add forgotPasswordHref and resolveErrorMessage to SignInForm
  - Files: packages/auth-ui/src/sign-in-form.tsx
  - AC: AC-13, AC-14
  - Tests: packages/auth-ui test: link shown only with href; resolver output replaces raw message; backward compatible without props
  - Blocked by: T-016 — Blocks: T-065
- [x] **T-063** (complexity: 2, PR2) — Admin sign-in error mapper (status/code -> i18n key)
  - Files: apps/admin/src/lib/auth-signin-errors.ts
  - AC: AC-13
  - Tests: apps/admin/test/lib/auth-signin-errors.test.ts (all 7 rows of the 6.11 table)
  - Blocked by: T-016 — Blocks: T-064
- [x] **T-064** (complexity: 3, PR2) — i18n keys es/en/pt: add errors and forgotPassword, drop orphans
  - Files: packages/i18n/src/locales/es/admin-pages.json; packages/i18n/src/locales/en/admin-pages.json; packages/i18n/src/locales/pt/admin-pages.json
  - AC: AC-13
  - Tests: pnpm check:i18n-keys; i18n guard tests
  - Blocked by: T-063 — Blocks: T-065, T-075
- [x] **T-065** (complexity: 3, PR2) — Create routes/auth/signin.tsx
  - Files: apps/admin/src/routes/auth/signin.tsx
  - AC: AC-13
  - Tests: apps/admin/test/routes/auth/signin.test.tsx (redirect sanitiser: /accommodations kept, //evil.com and https://... -> /dashboard; error messages; no social, no signup link)
  - Blocked by: T-058, T-062, T-064, T-060 — Blocks: T-066, T-067, T-068, T-075, T-078, T-079, T-080, T-081
- [x] **T-066** (complexity: 1, PR2) — Redirect routes/auth/index.tsx to /auth/signin and verify auth.tsx exceptions
  - Files: apps/admin/src/routes/auth/index.tsx; apps/admin/src/routes/auth.tsx
  - AC: AC-13
  - Tests: route test: /auth -> /auth/signin; logged-in /auth/signin -> /
  - Blocked by: T-065 — Blocks: T-075
- [x] **T-067** (complexity: 2, PR2) — Logout destinations: auth-context and header-user go to /auth/signin
  - Files: apps/admin/src/contexts/auth-context.tsx; apps/admin/src/integrations/clerk/header-user.tsx
  - AC: AC-15
  - Tests: apps/admin/test/contexts/auth-context.test.tsx updated
  - Blocked by: T-058, T-065 — Blocks: T-073, T-074
- [x] **T-068** (complexity: 2, PR2) — forbidden.tsx: leave via /auth/signin and refresh docblocks
  - Files: apps/admin/src/routes/auth/forbidden.tsx
  - AC: AC-19
  - Tests: component test: sign out calls the admin client and navigates to /auth/signin; shows the admin-session email
  - Blocked by: T-059, T-065, T-061 — Blocks: T-076
- [x] **T-069** (complexity: 2, PR2) — API: resolveResetEmailCallbackUrl pure function
  - Files: apps/api/src/lib/reset-password-callback.ts
  - AC: AC-14
  - Tests: apps/api/test/lib/reset-password-callback.test.ts (admin origin accepted, other origin dropped, malformed URL, no callback)
  - Blocked by: T-016 — Blocks: T-070
- [x] **T-070** (complexity: 2, PR2) — API: sendResetPassword uses the BA url and appends callbackUrl
  - Files: apps/api/src/lib/auth.ts; apps/api/src/lib/auth-base-options.ts
  - AC: AC-14
  - Tests: apps/api/test/lib/auth.reset-password-mail.test.ts (link carries callbackUrl; unchanged when none)
  - Blocked by: T-069 — Blocks: T-082
- [x] **T-071** (complexity: 3, PR2) — Web forgot-password passes callbackUrl into redirectTo
  - Files: apps/web/src/pages/[lang]/auth/forgot-password.astro; apps/web/src/components/auth/ForgotPassword.client.tsx
  - AC: AC-14
  - Tests: apps/web test: valid callback appended; foreign origin dropped (validateCallbackUrl)
  - Blocked by: T-016 — Blocks: T-082
- [x] **T-072** (complexity: 2, PR2) — Web reset-password validates callbackUrl and passes it as signInUrl
  - Files: apps/web/src/pages/[lang]/auth/reset-password.astro; apps/web/src/components/auth/ResetPassword.client.tsx
  - AC: AC-14
  - Tests: apps/web test: valid callback becomes signInUrl; foreign origin falls back to the web login
  - Blocked by: T-016 — Blocks: T-082

### Phase: Integration

#### PR1

- [x] **T-014** (complexity: 2, PR1) — Wire the guard into package.json, check:guards and the ci.yml Guards job
  - Files: package.json; .github/workflows/ci.yml
  - AC: AC-17
  - Tests: pnpm check:auth-base-path-literals exits 0 on the tree; check-ci-guard-wiring passes
  - Blocked by: T-012 — Blocks: T-016

#### PR2

- [x] **T-032** (complexity: 2, PR2) — Mount createBetterAuthRouter admin variant at /api/admin-auth
  - Files: apps/api/src/routes/index.ts; apps/api/src/routes/auth/handler.ts
  - AC: AC-3, AC-13
  - Tests: apps/api/test/routes/auth/handler.test.ts (admin lockout works; sign-up route absent; web router unchanged)
  - Blocked by: T-010, T-027 — Blocks: T-042, T-046, T-048, T-054, T-058, T-060
- [x] **T-033** (complexity: 2, PR2) — Add admin entries to rate-limit.ts and sandbox-account-guard
  - Files: apps/api/src/middlewares/rate-limit.ts; apps/api/src/middlewares/sandbox-account-guard.ts
  - AC: AC-11, AC-13
  - Tests: apps/api/test/middlewares/sandbox-account-guard.routes.test.ts (frozen list updated); rate-limit tests for AUTH_BASE_PATHS and admin get-session
  - Blocked by: T-011, T-027 — Blocks: T-042, T-046
- [x] **T-034** (complexity: 2, PR2) — Add admin cookie prefixes to cache.ts, admin path to NO_CACHE, X-Hospeda-Surface to CORS
  - Files: apps/api/src/middlewares/cache.ts; apps/api/src/middlewares/cache.constants.ts; apps/api/src/utils/env-config-helpers.ts
  - AC: AC-1, R-3
  - Tests: apps/api/test/middlewares/cache.auth-cookie-names.test.ts (reads cookie names of both real instances); CORS preflight test allows X-Hospeda-Surface
  - Blocked by: T-011, T-027 — Blocks: T-042, T-046, T-082
- [x] **T-037** (complexity: 3, PR2) — Add POST /admin/users/{id}/ban and /unban routes
  - Files: apps/api/src/routes/user/admin/ban.ts; apps/api/src/routes/user/admin/index.ts
  - AC: AC-10, AC-18
  - Tests: apps/api/test/routes/user/admin/ban.test.ts (401, 403, 400, 404, 422 order per 6.12)
  - Blocked by: T-036, T-030, T-031 — Blocks: T-044, T-045
- [x] **T-048** (complexity: 2, PR2) — e2e: signInAdminSurface helper and prefix-agnostic extractSessionCookie/refreshSession
  - Files: apps/e2e/fixtures/api-helpers.ts
  - AC: R-11
  - Tests: a scoped e2e check that admin-surface sign-in returns a hospeda-admin cookie
  - Blocked by: T-032 — Blocks: T-049
- [x] **T-049** (complexity: 2, PR2) — e2e: shared useAdminSession fixture
  - Files: apps/e2e/fixtures/admin-session.ts
  - AC: R-11
  - Tests: used by the migrated specs (next two tasks)
  - Blocked by: T-048 — Blocks: T-050, T-051, T-052, T-074
- [ ] **T-053** (complexity: 1, PR2) — PR2 deploy gate: confirm secret present, then deploy staging (owner approval)
  - Files: Coolify
  - AC: AC-12, R-4
  - Tests: hops health staging after rollout; no deploy without explicit owner OK and a notice to peer agents
  - Blocked by: T-017, T-082 — Blocks: T-083
- [ ] **T-084** (complexity: 1, PR2) — Promote staging to main with PR2 (owner decision)
  - Files: PR staging -> main
  - AC: AC-12
  - Tests: hops merge verdict; whats-new audit
  - Blocked by: T-083 — Blocks: T-085

### Phase: Testing

#### PR1

- [x] **T-013** (complexity: 2, PR1) — Mutation tests for the base-path literals guard
  - Files: scripts/\_\_tests\_\_/check-auth-base-path-literals.test.ts
  - AC: AC-17
  - Tests: added literal -> red; literal inside a comment -> green; concatenation -> green (declared blind spot)
  - Blocked by: T-012 — Blocks: T-016
- [x] **T-015** (complexity: 2, PR1) — Confirm cookie-name and shared-session tests are untouched by PR1
  - Files: apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts; packages/config/src/\_\_tests\_\_/auth-session-cookie.test.ts
  - AC: G-7
  - Tests: affected-suite run via pnpm test:changed (never full suites)
  - Blocked by: T-002, T-007, T-010, T-011 — Blocks: T-016
- [x] **T-016** (complexity: 2, PR1) — PR1 gate: typecheck api+admin+mobile, lint, guards
  - Files: n/a
  - AC: G-7, R-5
  - Tests: pnpm typecheck (api, admin, mobile), pnpm check, pnpm check:guards
  - Blocked by: T-014, T-013, T-015, T-008 — Blocks: T-017, T-018, T-021, T-024, T-026, T-031, T-035, T-038, T-062, T-063, T-069, T-071, T-072

#### PR2

- [x] **T-028** (complexity: 3, PR2) — Fail-closed test for ADMIN_AUTH_DISABLED_PATHS
  - Files: apps/api/test/lib/auth-admin.disabled-paths.test.ts
  - AC: AC-3, R-6
  - Tests: enumerates getAdminAuth().api paths; every path outside the allowlist must be disabled or in the declared parametrised list
  - Blocked by: T-027 — Blocks: T-082
- [x] **T-040** (complexity: 2, PR2) — Test the data-migration (deletes row, idempotent, spares other roles)
  - Files: packages/seed/test/data-migrations/NNNN-hos-2766-client-manager-no-user-block.test.ts
  - AC: AC-18
  - Tests: deletes the row; second run with zero rows succeeds; SUPER_ADMIN and ADMIN rows untouched
  - Blocked by: T-039 — Blocks: T-045
- [x] **T-041** (complexity: 1, PR2) — Confirm untouched seed tests and CLIENT_MANAGER actor tests
  - Files: packages/seed/test/role-permission-audit.test.ts; packages/schemas/test/enums/permission-naming-convention.guard.test.ts; apps/api/test/routes/user/admin/roles.test.ts; apps/api/test/helpers/auth.ts
  - AC: AC-18
  - Tests: run the four files via pnpm test:changed; expect no change
  - Blocked by: T-038 — Blocks: T-082
- [x] **T-042** (complexity: 3, PR2) — Integration harness (Jar, describe.each useSecureCookies) + AC-1/2/3
  - Files: apps/api/test/integration/auth/dual-instance-sessions.test.ts
  - AC: AC-1, AC-2, AC-3
  - Tests: pnpm test:integration scoped to this file
  - Blocked by: T-032, T-030, T-034, T-033 — Blocks: T-043
- [x] **T-043** (complexity: 3, PR2) — Integration: AC-5 cap per surface, AC-7 cross acceptance, AC-11 rate limit isolation
  - Files: apps/api/test/integration/auth/dual-instance-sessions.test.ts
  - AC: AC-5, AC-7, AC-11
  - Tests: same file, additional describe blocks
  - Blocked by: T-042 — Blocks: T-044
- [x] **T-044** (complexity: 3, PR2) — Integration: AC-6 same-secret surface guard, AC-9 ban with cookie cache, AC-12 pre-deploy cookie
  - Files: apps/api/test/integration/auth/dual-instance-sessions.test.ts
  - AC: AC-6, AC-9, AC-12
  - Tests: same file, additional describe blocks
  - Blocked by: T-043, T-037 — Blocks: T-082
- [x] **T-045** (complexity: 3, PR2) — Integration test for ban routes (AC-10, AC-18 with a real CLIENT_MANAGER actor)
  - Files: apps/api/test/integration/user/ban.test.ts
  - AC: AC-10, AC-18
  - Tests: pnpm test:integration scoped; run on a DB seeded from baseline and on one seeded from the old baseline plus db:seed:migrate
  - Blocked by: T-037, T-040 — Blocks: T-082
- [x] **T-046** (complexity: 3, PR2) — Update existing API tests that name cookies or assume one shared session
  - Files: apps/api/test/integration/auth/{banned-user-signin,signout-session,max-sessions,multi-session-signout}.test.ts; apps/api/test/integration/post/draft-cache-leak.test.ts; apps/api/test/lib/auth-mcp-flag-regression.test.ts; apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts; apps/api/test/middlewares/{cache.credentials-bypass,visitor-id,sandbox-account-guard.routes}.test.ts
  - AC: AC-12, G-7
  - Tests: each listed file run via pnpm test:changed
  - Blocked by: T-032, T-034, T-033, T-023 — Blocks: T-082
- [x] **T-047** (complexity: 2, PR2) — Confirm web and config tests that hardcode cookie names
  - Files: apps/web/test/lib/middleware-helpers.test.ts; apps/web/test/middleware.test.ts; apps/web/test/middleware-receipt-capability.test.ts; apps/web/test/pages/hos2655-audit.test.ts; apps/web/test/lib/{account/receipt-direct,api/user-bookmarks-api,editor/resolve-editor-page,editor/resolve-listing-editor-page,listing/resolve-listing-qr-page}.test.ts; packages/config/src/\_\_tests\_\_/auth-session-cookie.test.ts
  - AC: G-7
  - Tests: run via pnpm test:changed; web expectations should not change
  - Blocked by: T-002 — Blocks: T-082
- [x] **T-050** (complexity: 3, PR2) — e2e: replace the 15 local useAdminSession copies in tests/admin
  - Files: apps/e2e/tests/admin/**
  - AC: R-11
  - Tests: the 15 specs pass under a scoped e2e run
  - Blocked by: T-049 — Blocks: T-082
- [x] **T-051** (complexity: 3, PR2) — e2e: migrate the 11 other specs that inject a web cookie into the admin origin
  - Files: apps/e2e/tests/** (those matching sessionCookie and adminBaseUrl); apps/e2e/tests/host/host-01-onboarding-handoff.spec.ts; apps/e2e/tests/listing-owner/listing-owner-0{1,2,3}-*.spec.ts; apps/e2e/tests/newsletter/admin-send-flow.spec.ts
  - AC: R-11
  - Tests: specs pass under a scoped e2e run
  - Blocked by: T-049 — Blocks: T-082
- [x] **T-052** (complexity: 2, PR2) — e2e: review spec-096 e2e-05 and sec-02 for shared-session assumptions
  - Files: apps/e2e/tests/spec-096/e2e-05-profile-edit-web-to-admin.spec.ts; apps/e2e/tests/security/sec-02-guest-no-admin.spec.ts
  - AC: AC-3
  - Tests: both specs green
  - Blocked by: T-049 — Blocks: T-082
- [x] **T-057** (complexity: 2, PR2) — Admin guard test: no fetch( outside admin-fetch.ts
  - Files: apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts
  - AC: AC-17
  - Tests: fails when a fetch( is added elsewhere; blind spots documented in the header
  - Blocked by: T-055, T-056 — Blocks: T-082
- [x] **T-073** (complexity: 2, PR2) — Update existing admin tests for auth-client, auth-session, authed-guard, auth-context
  - Files: apps/admin/test/** (auth-client, auth-session, authed-guard, auth-context tests)
  - AC: AC-13, AC-15
  - Tests: pnpm test:changed in apps/admin
  - Blocked by: T-058, T-059, T-060, T-067 — Blocks: T-082
- [x] **T-074** (complexity: 3, PR2) — e2e: sec-0N-separate-sessions (AC-1, AC-2, AC-15 in one BrowserContext)
  - Files: apps/e2e/tests/security/sec-0N-separate-sessions.spec.ts
  - AC: AC-1, AC-2, AC-15
  - Tests: the spec itself
  - Blocked by: T-067, T-055, T-056, T-049 — Blocks: T-076, T-077
- [x] **T-075** (complexity: 3, PR2) — e2e: admin login through the UI (AC-13)
  - Files: apps/e2e/tests/security/sec-0N-separate-sessions.spec.ts
  - AC: AC-13
  - Tests: success with redirect, bad password, no social/signup
  - Blocked by: T-065, T-066, T-064 — Blocks: T-082
- [x] **T-076** (complexity: 2, PR2) — e2e: staff without ACCESS_PANEL_ADMIN (AC-19)
  - Files: apps/e2e/tests/security/sec-0N-separate-sessions.spec.ts
  - AC: AC-19
  - Tests: forbidden shows the email of B, sign out keeps the web as A
  - Blocked by: T-068, T-061, T-074 — Blocks: T-082
- [x] **T-077** (complexity: 1, PR2) — Local verification of AC-16 (web 4321, admin 3000, api 3001)
  - Files: n/a
  - AC: AC-16
  - Tests: manual: two accounts, distinct prefixes on localhost; needs the admin secret in apps/api local env
  - Blocked by: T-074 — Blocks: T-082
- [x] **T-082** (complexity: 2, PR2) — PR2 gate: lint, typecheck, scoped tests, guards, seed dual-write, migration drift, i18n; PR description with Closes HOS-2766
  - Files: n/a
  - AC: AC-17
  - Tests: pnpm check, typecheck, check:guards (incl. check-seed-dual-write.sh, check-ci-guard-wiring), env:check:registry, check:i18n-keys, scoped tests
  - Blocked by: T-044, T-045, T-046, T-047, T-050, T-051, T-052, T-028, T-020, T-022, T-041, T-034, T-057, T-073, T-075, T-076, T-077, T-070, T-071, T-072, T-078, T-079, T-080, T-081 — Blocks: T-053, T-083
- [ ] **T-083** (complexity: 3, PR2) — Smoke on staging (checklist items 1-6) with Claude in Chrome
  - Files: n/a (manual)
  - AC: AC-1, AC-2, AC-4, AC-9, AC-12, AC-14, AC-15
  - Tests: manual smoke, owner only logs in; items: two accounts, logout isolation, forgot password to admin, MCP OAuth end to end, staging+prod open together, ban by API
  - Blocked by: T-082, T-053 — Blocks: T-084, T-087
- [ ] **T-085** (complexity: 3, PR2) — Smoke on production (cookie prefixes, __Secure-, shared apex)
  - Files: n/a (manual)
  - AC: AC-1, AC-2, AC-4, AC-12
  - Tests: manual prod smoke per spec 14; sign-off via /smoke HOS-2766 (prod)
  - Blocked by: T-084 — Blocks: T-086

### Phase: Docs

#### PR2

- [x] **T-078** (complexity: 2, PR2) — Docs: auth-architecture.md
  - Files: docs/guides/auth-architecture.md
  - AC: G-1
  - Tests: markdown lint via pnpm check
  - Blocked by: T-065 — Blocks: T-082
- [x] **T-079** (complexity: 1, PR2) — Docs: auth-local-dev.md (admin secret in the api local env)
  - Files: docs/guides/auth-local-dev.md
  - AC: AC-16, R-10
  - Tests: markdown lint
  - Blocked by: T-065 — Blocks: T-082
- [x] **T-080** (complexity: 1, PR2) — Docs: apps/api/docs/route-architecture.md (mount and header rule)
  - Files: apps/api/docs/route-architecture.md
  - AC: G-2
  - Tests: markdown lint
  - Blocked by: T-065 — Blocks: T-082
- [x] **T-081** (complexity: 1, PR2) — Docs: apps/admin/CLAUDE.md (admin has its own login again)
  - Files: apps/admin/CLAUDE.md
  - AC: D-1
  - Tests: markdown lint
  - Blocked by: T-065 — Blocks: T-082

### Phase: Cleanup

#### PR2

- [ ] **T-086** (complexity: 1, PR2) — Cleanup: record env var and migrations on the Linear issue; link follow-up HOS-2954
  - Files: Linear HOS-2766
  - AC: D-5
  - Tests: n/a
  - Blocked by: T-085 — Blocks: none
- [ ] **T-087** (complexity: 2, PR2) — Cleanup: dead code and leftovers
  - Files: apps/admin/src/lib/authed-guard.ts; packages/i18n/src/locales/*/admin-pages.json; apps/api/src/lib/auth.ts
  - AC: G-1
  - Tests: pnpm lint + rg checks: no references to buildWebSigninHref, buildWebForbiddenHref, orphan signin keys, unused isUserSoftDeleted import
  - Blocked by: T-083 — Blocks: none

## Replan 2026-12-10 (owner decision D-10 and wave C leftovers)

- [x] **T-088** (complexity: 3, PR2) — Add PermissionEnum.USER_BLOCK_PRIVILEGED and update frozen permission guards [NEW]
  - Blocked by: T-036 — Blocks: T-089, T-090
- [x] **T-089** (complexity: 2, PR2) — Grant USER_BLOCK_PRIVILEGED to SUPER_ADMIN: seed baseline + data-migration [NEW]
  - Blocked by: T-088 — Blocks: T-090
- [x] **T-090** (complexity: 3, PR2) — Enforce USER_BLOCK_PRIVILEGED in UserService.banUser/unbanUser [NEW]
  - Blocked by: T-088, T-089 — Blocks: T-091
- [x] **T-091** (complexity: 2, PR2) — Route test: 403 when banning a privileged target without USER_BLOCK_PRIVILEGED [NEW]
  - Blocked by: T-090 — Blocks: T-082
- [x] **T-092** (complexity: 1, PR2) — Admin cleanup: AuthNotFound link to /auth/signin and drop unused fetchPreferredLocale [NEW]
  - Blocked by: T-065 — Blocks: T-082
- [x] **T-093** (complexity: 3, PR2) — Admin origin rule: a request from the web origin cannot use the admin session (review I-2) [NEW]
  - Blocked by: T-082 — Blocks: none
