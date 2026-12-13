# F7. Guards out of vitest

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F7>`.
Hard dependency: F0. Soft dependency: F1 T-1.7, the Guards split. Follows spec section 6.4.

## Goal

Tests that only read source files and assert a rule (static guards) stop paying vitest's
per-file import and setup cost in the unit shards. Each one becomes one of:

- a fast `scripts/check-*.ts` guard;
- a test in a dedicated `static` vitest project with no setupFiles and the node
  environment.

Cheap, staged-scoped guards also run in pre-commit through one runner. `test:scripts` and
the bun suites run only when their inputs change.

## Rationale (estimates, E)

- **apps/api:** 77 pure static guard files, ~278 tests (report 03 D).
- **apps/web:** 545 files read source or data from disk without rendering; 277 of them are
  pure string scans (report 04 B). Each pays web's jsdom setup and lazy i18n bootstrap.
- **Packages:** ~28 scanners and the seed fixture checks (report 05 E).
- **admin:** the route-permission tests (report 04 C3) assert the same rule per route file.
- **Guards job:** `test:scripts` takes 98 s and runs on every PR, even when nothing under
  `scripts/` changed (measured, report 01).
- **Pre-commit:** the ilike scan greps the whole repo on every commit. It is not
  staged-scoped (verified, `.husky/pre-commit` step 1.5).

## Scope: files to touch

- New `scripts/precommit/run-staged-guards.ts`, `scripts/precommit/registry.ts` and their tests.
- `.husky/pre-commit`: replace step 1.5 with the runner.
- New `scripts/check-api-static-guards.ts`, `scripts/check-web-*.ts` (clusters),
  `scripts/check-package-scanners.ts` and `scripts/check-admin-route-permissions.ts`, each
  with a non-vacuity test under `scripts/__tests__/`.
- The deleted vitest guard files.
- `apps/web/vitest.config.ts` and `apps/api/vitest.config.ts`: a `static` project.
- `.github/workflows/ci.yml` and root `package.json`.

## Design

### T-7.1 Staged-file pre-commit runner

- **`registry.ts`** exports
  `readonly GuardEntry[] = [{ id, globs, run: ({ files }) => Promise<{ ok, messages }>, budgetMs }]`.
- **`run-staged-guards.ts`:**
  1. reads `git diff --cached --name-only --diff-filter=ACMR`;
  2. matches each entry's globs;
  3. runs the matching entries in-process (imported `run()`, never `spawn tsx`);
  4. prints per-guard timings and fails on any `ok: false`.
- **Budget.** When a guard exceeds `budgetMs` (≤ 2000), the runner prints a warning naming
  it. A test asserts every registered guard's `budgetMs` ≤ 2000.
- **Initial entries**, each staged-scoped:
  - unsafe-ilike (a port of `check-unsafe-ilike.sh` logic over the staged files only);
  - `check-vitest-worker-cap`;
  - `check-no-disabled-tests`;
  - `check-permissive-status-asserts` (if F4 has landed);
  - `check-one-test-location` (if F6 has landed).
- **CI still runs every guard repo-wide** in the Guards jobs. Pre-commit is a fast subset,
  never the gate.

### T-7.2 api static guards → one script

- **Inventory.** List the api tests that only `readFileSync`/`readdirSync`/`glob` source
  files and assert a pattern, with no `initApp`, no mocks and no imports from `src` beyond
  constants. Commit the list in this doc.
- **Port** them into `scripts/check-api-static-guards.ts`, one named rule each (~55 after
  merging rules that are the same). Each rule keeps its original header text and blind
  spots.
- **Non-vacuity tests**: one failing and one passing fixture per rule, table-driven.
- **Wiring:** its own Guards step and in `check:guards` (spec section 6.4 wiring rule).
  `check-ci-guard-wiring` (T-3.7) enforces it.

### T-7.3 web clusters

Port these clusters, each to one script:

- **cache contract:** session-blind pages, cache tags and `ssr-protected-cookie-forwarding`.
  The guard `apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts` is
  referenced by CLAUDE.md. Update that reference in a separate docs commit if it moves.
- **retired surfaces:** retired routes or words.
- **css:** vanilla CSS rules, no Tailwind in web.
- **listing composition.**
- **i18n usage:** no hardcoded strings, key presence.

Tests that must keep TypeScript AST semantics may stay in the `static` vitest project
(T-7.6) instead of becoming scripts. Decide per cluster, with the measured time of each.

### T-7.4 package scanners and seed fixtures

Port the ~28 package scanners (report 05 E list; re-count) and the seed fixture
consistency checks. Some may already have script twins; check `scripts/check-*` first.
When a vitest test and a script assert the same rule, delete the test (justification d).

### T-7.5 admin route permissions

- **`check-admin-route-permissions.ts`** asserts that every `apps/admin/src/routes/**`
  route with a `beforeLoad` guard declares its permission per the admin convention.
- **Delete the per-route C3 tests.** Mutation: remove one route's permission and the
  script fails.

### T-7.6 `static` vitest project + triage of web page-source contracts

- **Add a project** named `static` to `apps/web` and `apps/api`: `environment: 'node'`,
  no setupFiles, `include: ['test/static-guards/**', 'test/**/*.guard.test.ts']`. It runs
  in the same turbo `test` task.
- **Move the remaining source-reading tests that need vitest** (AST, imports of
  constants) there.
- **Triage the A21 "halves"**: files that mix a render test and a source scan. Split each
  into a render part, which stays in the main project, and a static part.
- **Measure** web unit wall time before and after.

### T-7.7 Path-filtered `test:scripts` and bun suites

- **In the Guards job,** gate `pnpm test:scripts` and the bun test steps behind a
  `dorny/paths-filter` step (same mechanism as T-3.8 and F9).
- **Filter:** `scripts/**`, `package.json`, `pnpm-lock.yaml`, `.github/workflows/**`,
  `turbo.json`, `vitest*.ts`, and the paths the script tests read (audited the same way
  as T-1.4).
- **Always run them** on pushes to `staging`/`main` and on PRs to `main`.
- The `check-ci-guard-wiring` guard learns that a filtered step still counts as wired.

### T-7.8 Re-measure and close

Measure the Guards jobs and the unit shards, and complete the ledger.

## Acceptance criteria

- **AC-F7-1.** The pre-commit runner runs only guards whose globs match staged files. A
  commit staging one `.md` file runs zero guards. A commit staging one api test file runs
  the matching guards in ≤ 2 s total on the owner's machine (measured, posted).
- **AC-F7-2.** `.husky/pre-commit` no longer greps the whole repo for ilike. The staged
  port catches a raw `ilike(` in a staged file (mutation).
- **AC-F7-3.** Every ported rule has a failing fixture and a passing fixture.
  `check-ci-guard-wiring` is green, so every new script is its own CI step and is in
  `check:guards`.
- **AC-F7-4.** The deleted vitest guard files are in the ledger, with justification (d)
  naming the script and its CI step.
- **AC-F7-5.** On a PR that touches only `apps/web/src`, the Guards job skips
  `test:scripts` and the bun suites (log shows them skipped). On a push to `staging` they
  run.
- **AC-F7-6.** The web and api unit wall times (summed shards, full miss) fall. Record the
  numbers. The Guards jobs stay ≤ 300 s each (G-12).

## Risks and mitigations

- **R-F7-1. A ported guard loses a case the regex test caught.**
  - Mitigation: port the old test's fixtures as the script's fixtures before deleting it.
- **R-F7-2. The pre-commit runner slows commits.**
  - Mitigation: the budget assertion and staged scoping. CI remains the gate.
- **R-F7-3. The path filter skips `test:scripts` when a script reads a changed file
  elsewhere.**
  - Mitigation: an audited filter list, and full runs on push.

## Rollback

Restore the vitest files from git. Remove the runner step from `.husky/pre-commit` and
restore step 1.5.

## Local-resource impact

Positive. Cheaper unit runs (no jsdom for scans), and faster, staged-scoped commits.

## Staging-mergeability

Every port adds the script first, then deletes the tests in the same PR, with CI green.

## PR plan

1. `[HOS-<F7>] chore(precommit): one staged-file guard runner with a 2 s budget` (T-7.1)
2. `[HOS-<F7>] ci(guards): move api static guard tests to one script` (T-7.2)
3. `[HOS-<F7>] ci(guards): move web source-contract clusters to scripts` (T-7.3, one PR per cluster)
4. `[HOS-<F7>] ci(guards): move package scanners and seed fixture checks to scripts` (T-7.4)
5. `[HOS-<F7>] ci(guards): one admin route-permission guard` (T-7.5)
6. `[HOS-<F7>] test(web,api): add a static vitest project and split mixed files` (T-7.6)
7. `[HOS-<F7>] ci(guards): run script and bun suites only when their inputs change` (T-7.7)
8. `[HOS-<F7>] chore(test): close guards migration with measurements` (T-7.8). The last PR carries `Closes HOS-<F7>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-7.1 | Staged-file pre-commit runner + ilike port | M | T-0.7 |
| T-7.2 | api static guards → script | L | T-3.7 |
| T-7.3 | web clusters → scripts | L | T-3.7 |
| T-7.4 | package scanners + seed fixtures → scripts | M | T-3.7 |
| T-7.5 | admin route-permission guard | S | — |
| T-7.6 | `static` vitest project + mixed-file split | M | — |
| T-7.7 | path-filter `test:scripts` and bun | S | T-1.7 |
| T-7.8 | Re-measure + ledger | S | T-7.2 to T-7.7 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-7.1 | `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/precommit`; a scratch commit with one staged `.ts` file |
| T-7.2-7.5 | `pnpm check:<name>`; `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-<name>.test.ts` |
| T-7.6 | `pnpm --filter hospeda-web exec vitest run --project static` |
| T-7.7 | one scratch PR touching only `apps/web/src` |

**Definition of done for every task:** its ACs are met and its ledger rows are filled.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| web unit summed wall (full miss) | 4172 s | |
| api unit summed wall (full miss) | 3073 s | |
| Guards jobs | | |
| Pre-commit wall (1 staged `.ts`) | | |

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| `apps/admin/test/billing-deadlines-route.guard.test.ts` > protects and renders the deadlines screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-addon-catalog-route.guard.test.ts` > requires the existing permission and mounts the single screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-plan-catalog-route.guard.test.ts` > requires maintenance permission and renders the feature screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-settings-route.guard.test.ts` > requires billing settings view permission and renders the signup freeze card | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-subscriptions-route.guard.test.ts` > protects the list route / protects the detail index route with the inspection permission | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/listing-fix-requests-route.guard.test.ts` > requires LISTING_MODERATE and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/partner-applications-route.guard.test.ts` > requires PARTNER_RESOLVE_APPLICATION and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
