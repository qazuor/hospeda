---
title: CI fast and healthy test suite
linear: HOS-2799
statusSource: linear
created: 2026-12-06
type: chore
areas:
  - devops
  - api
  - web
  - admin
  - db
---

# CI fast and healthy test suite

> Epic. This file is the index and holds every cross-cutting rule. The detail of
> each phase (design, files, acceptance criteria, tasks) lives in
> `docs/phase-<n>-<slug>.md`. Each phase becomes one Linear sub-issue, and each
> task (`T-<phase>.<n>`) becomes one Linear sub-issue of its phase.

## 1. Summary

Make CI as fast as it can be without losing coverage of real behaviour, and make
running tests on a developer machine safe by default.

The epic is ten phases (F0 to F9). Each one merges straight to `staging` and
leaves CI green. The work covers:

- measurement artifacts, so every later phase can measure without running anything locally;
- local resource limits that are on by default;
- CI quick wins: Postgres durability, a build cache key that differs per shard, integration caching;
- flaky test fixes;
- deleting dead, pointless and duplicated tests, with a ledger that proves coverage holds;
- moving the API integration suite's DB-free files out of the Postgres job;
- parallel integration suites, each worker on its own database cloned from a template and namespaced per worktree;
- moving guards out of vitest and into scripts and a staged-file pre-commit runner;
- unit runtime fixes: vitest projects per environment, lazy setup;
- CI orchestration: path filters, duration-based sharding, final shard counts.

## 2. Problem

All numbers in this section are **measured**. Source: audit report
`01-ci-timing-flaky.md` and `appendix.md`, generated from 5 fully-logged runs
and 150 `ci.yml` runs (2026-12-01..06), plus 60 `e2e-pr.yml` runs.

- **A green push to `staging` takes 27-30 min.** The critical path is Build
  (median 76 s) followed by API integration shard 4/4 (median 1550 s, max 1621 s).
- **The API integration suite runs one file at a time.** One worker per shard,
  `fileParallelism: false` (`apps/api/vitest.config.integration.ts:84`). About 74% of
  shard time is per-file overhead: import 42%, setup 22%, transform 9%, tests 27%.
- **Unit shards rebuild the monorepo on a cache miss.** On run 47611835081 the
  shards took 1298-1437 s. One example: shard 2 spent 05:17:55 to 05:27:12
  building before any test ran. The build cache key differs in every job that
  passes `-- --shard=N/M` (report 01 finding 2; it still needs verifying, see F1).
- **`test:integration` is never cached.** `turbo.json:75-83` sets `cache: false`. On
  3 pushes the unit suite hit the cache 165 out of 165 times, and those pushes
  still spent 25-27 min on integration (about 126 runner-minutes each).
- **Jobs are cut by the timeout.** `timeout-minutes: 30` cut 25 jobs at 1803-1827 s
  across 12 runs: 14 unit shards and 11 API shards.
- **Flakiness.** 15 of 150 runs needed `attempt > 1`. Of 12 reruns inspected: 5 were
  timeouts, 7 were a test that passed on rerun with the same SHA, and 2 were
  Typecheck killed for running out of memory. 21 runs failed; about 9 of those
  were genuine regressions.
- **Guards.** The Guards job runs 122 serial steps and takes a median of 485 s. It
  is not on the critical path. `ci.yml:619-620` and `ci.yml:629-630` run the same
  `check-hospeda-email-domain.sh` step twice.
- **Every job pays a fixed cost of about 110-130 s.** Containers take 21 s, setup
  takes 33-37 s (a 546 MB cache restore plus `pnpm install`), and the post steps
  take 9-14 s.
- **Running tests locally is unsafe** (owner requirement 2).
  - The owner's machine has 16 cores and 62 GB of RAM. It has frozen when full
    package suites ran; packages hold 8-11k tests each.
  - About 16 vitest configs set no `maxWorkers`. Vitest then defaults to
    "available parallelism minus one", which is **15 workers** on that machine.
  - The root `pnpm test:integration` runs turbo at its default concurrency of 10
    (`turbo.json:90`), so 5 integration suites hit one Postgres at the same time.
  - Integration database names are fixed by default, so two worktrees drop each
    other's database. Agents work around this by wrapping runs in
    `flock /home/qazuor/projects/WEBS/.hos1352-integration.lock`.

## 3. Goals

Every target is a number that the close-out (section 9.2) measures with
`scripts/ci/ci-timings.ts` (added in F0) over at least 10 green runs of the
named kind.

| ID | Goal | Baseline (measured) | Target |
|---|---|---|---|
| G-1 | Wall time of a green full CI run on push to `staging`: unit hits the cache, integration misses it | 27-30 min | **≤ 12 min** |
| G-2 | Wall time of a green PR run with a full unit-cache miss (e.g. a `@repo/schemas` change) | 24-30 min, shards up to 1437 s | **≤ 15 min** |
| G-3 | Wall time of a green PR run touching only `apps/web/**` | same as G-1 (all 7 integration legs run) | **≤ 10 min**, integration legs skipped |
| G-4 | Wall time of a docs-only / `.specs/`-only PR | same as G-1 | **≤ 6 min** |
| G-5 | Slowest API integration leg | median 1550 s | **≤ 480 s** |
| G-6 | Jobs cut by `timeout-minutes` per 150 runs | 25 | **0** |
| G-7 | Runs needing `attempt > 1` per 150 runs | 15 (10%) | **≤ 3 (2%)** |
| G-8 | Runner-minutes per full push run (sum of job durations) | ~143 min (computed from `appendix.md` A1 medians) | **≤ 85 min (-40%)** |
| G-9 | Peak process count of `pnpm test` from the repo root on the owner's machine | unbounded (up to 4 × 15 workers) | **≤ 12 vitest workers**, verified by sampling |
| G-10 | Peak process count of `pnpm test:integration` locally | 5 suites × 1-3 workers on one shared DB | **≤ 4 workers**, all on namespaced databases |
| G-11 | Coverage of real behaviour | per-package floors in `ci.yml:1261-1276` | **no package below its floor or more than 0.5 pt under its F0 baseline**, measured on the on-demand coverage run |
| G-12 | Guards job feedback | 485 s, one serial job | **≤ 300 s per guard job** |

## 4. Non-goals

- NG-1. Raising coverage. HOS-99 owns that. This epic only guarantees coverage does not drop (G-11).
- NG-2. Rewriting tests for style. A test is touched only when it is slow, flaky,
  duplicated, pointless, misplaced or permissive.
- NG-3. Changing the runner type (larger or self-hosted runners). This is
  revisited only through OQ-4 (budget).
- NG-4. Product code changes. The exception is a test seam that a flaky-test fix
  needs (F2), and that seam must not change behaviour.
- NG-5. The Playwright e2e suite (`apps/e2e`, `e2e-nightly.yml`) is out of scope, except
  what OQ-7 = (c) brings in: the e2e flakes (F2 T-2.7) and the `e2e-pr.yml` path filter
  plus Postgres tuning (F9 T-9.6).
- NG-6. Mobile (`apps/mobile`) beyond applying the shared worker helper.
- NG-7. HOS-716 (397 tests mock a whole workspace module). This epic does not fix
  it, but every new mock written here must follow its rule.

## 5. Current baseline

### 5.1 Measured CI baseline (report 01 + appendix A1, D1)

Job durations in seconds over 5 runs, median:

| Job | Median s | Notes |
|---|---|---|
| Build | 76 | 327 on a full miss |
| Typecheck | 68 | 284 on a miss; 2 OOM kills seen |
| Lint | 64 | |
| SAST | 82 | |
| Dependency Audit | 65 | |
| CSP Headers | 92 | |
| Guards | 485 | 122 serial steps |
| Unit shard 1-5 (cache hit) | 72-77 | 395-1437 on a miss |
| Integration api 1/4 / 2/4 / 3/4 / 4/4 | 1296 / 1362 / 1247 / 1550 | shard 4 is the slowest in 4 of 5 runs |
| Integration packages | 723 | db + seed + verticals + cutover-db |
| Integration service-core 1/2 / 2/2 | 548 / 580 | already `maxWorkers: 3` |

Other measured facts:

- **Unit wall time per package, summed over the 5 shards, on a full miss:** web 4172 s,
  api 3073 s, service-core 3072 s, admin 1662 s, seed 895 s. service-core unit is 92% import.
- **API integration tests:** 2816 in total, median 61 ms, p90 1202 ms. 765 tests fall in
  the 800-1500 ms band, which is the signature of `testDb.clean()`. They sum to 867 s
  per run.
- **Variance:** the same file set varies 892-1448 s between runs (CV 17%).
- **Slowest unit file:** `apps/api/test/utils/qr-center-logo.decode.test.ts`, median 103 s.
- **e2e:** the median green run takes 1171 s. 6 of 60 runs failed, 4 of them in visual regression.

### 5.2 Estimated inventory (reports 02-05; static regex counts, ±3%, NOT measurements)

| Area | Files | Cases | Source |
|---|---|---|---|
| apps/api unit (`test/routes` + rest) | ~1278 | ~10.7k | 03 |
| apps/api integration | 528 (re-counted 2026-12-06) | ~2.45k | 02/03 |
| ...of which never reference `testDb`/`test-database` | 178 (re-counted) | ~574 | 02 |
| apps/api `test/e2e` (not run by CI) | 12 | ~119 | 03 |
| apps/web | 1593 | 16,519 | 04 |
| ...read source/data from disk, no render | 545 | 5,570 | 04 |
| apps/admin | 592 | 5,624 | 04 |
| service-core (unit 985 / integration 486) | 1471 | 11,507 | 05 |
| schemas | 541 | 8,611 | 05 |
| db (integration 206) | 364 | 2,876 | 05 |
| seed (data-migrations 139) | 267 | 1,850 | 05 |
| scripts/__tests__ | 172 | 2,053 | 05 |
| Total across the repo | ~7,574 | | 01 |

These are candidates, not decisions. Every phase re-counts what it touches
before deleting anything (section 6.3).

### 5.3 Verified configuration facts (read 2026-12-06 at `e00eaf9b84`)

- **Only `apps/admin/vitest.config.ts` extends `vitest.shared.config.ts`.**
  - These configs hard-code `maxWorkers: 3`: api unit (`apps/api/vitest.config.ts:51`),
    web (`apps/web/vitest.config.ts:80`), service-core, db, schemas, seed, i18n, logger,
    media, notifications, config, analytics, auth-ui, icons, feedback and ai-core.
  - The rest set nothing and get vitest's default of available parallelism minus
    one: verticals, payments, content-moderation, email, utils, test-clock, help,
    design-tokens, portal-routes, cache-tags, tailwind-config, typescript-config,
    billing-verticals-contract, mobile, e2e and scripts. That default is 15 workers
    locally and 3 on a 4-vCPU runner.
- **`VITEST_MAX_FORKS` is very probably inert.**
  - `ci.yml:901-902` sets `VITEST_MAX_FORKS: 1`, but turbo 2 runs in strict env mode
    (`ci.yml:1126-1129` relies on it), and `turbo.json` lists the variable in neither
    `globalEnv`, `env` nor a passthrough list.
  - So admin very probably runs 3 workers in CI, not 1. For the same reason the
    documented local override `VITEST_MAX_FORKS=6 pnpm test` never reaches vitest.
  - F0 T-0.3 verifies this by printing the resolved count.
- **Each integration suite names its database its own way.**
  - Fixed defaults: `hospeda_api_integration_test`, `hospeda_integration_test` (db),
    `hospeda_service_integration_test`, `hospeda_seed_integration_test` and
    `hospeda_verticals_integration_test`.
  - The overrides also differ: api and db read `HOSPEDA_TEST_DATABASE_NAME`
    (`apps/api/test/integration/global-setup.ts:60-71`), service-core reads
    `HOSPEDA_SERVICE_TEST_DB_NAME` and seed reads `HOSPEDA_SEED_INTEGRATION_DB_NAME`.
    verticals has no override.
  - Under turbo only `HOSPEDA_SEED_INTEGRATION_DB_NAME` survives strict env
    (`turbo.json:78-82`).
  - api and db share one variable, so setting it for one run collides the two suites.
- **No integration globalSetup clones a template; each runs the migration chain.**
  The chain is 271 SQL files plus 41 extras files. `CREATE DATABASE ... TEMPLATE`
  appears only inside seed tests and in `hops db fresh`.
- **The integration suite depends on `apps/api/test/e2e/` even though it is a separate suite.**
  - Its setupFiles are `test/e2e/setup/env-setup.ts` and `test/e2e/setup/test-database.ts`
    (`apps/api/vitest.config.integration.ts:65-68`).
  - 357 integration files import `test/e2e/setup` and 8 import `test/e2e/helpers`.
  - `e2e-nightly.yml:255` runs `vitest.config.e2e.ts` over `test/integration/security`.
- **The disabled-test step misses `.tsx` and colocated tests.** `ci.yml:699-711` greps
  only `*.test.ts` under `apps/*/test` and `packages/*/test`. 4 hard skips live in
  `.tsx` files and pass it today:
  - `packages/feedback/test/components/FeedbackFAB.test.tsx:101,338`
  - `packages/feedback/test/e2e/fab-minimize.test.tsx:209,263,347`
  - `apps/admin/test/smoke/accommodations.smoke.test.tsx:202`
  - `apps/web/test/components/shared/cards/ReviewCard.react.test.tsx:38`
- **turbo's `test` inputs leave files out.** `turbo.json:63` lists only
  `src/**/*.ts(x)` and `test/**/*.ts(x)`, so `vitest.config.ts`, `package.json`, `.json`,
  `.astro`, `.css` and `integrations/**` are not inputs. Correctness rests on the
  same-package `build` hash, which every `test` depends on. A test that reads a file
  outside its package is invisible to the cache (F1 T-1.4).
- **The service-core unit suite retries every failure** (`retry: 1`,
  `packages/service-core/vitest.config.ts:11`).
- **Nothing runs `vitest.shared.config.test.ts`.** The root `vitest.config.ts` projects
  do not include it, and no script invokes `vitest.shared.config.test-runner.ts`.
- **Husky hooks** (each item verified):
  - `.husky/pre-commit:65-83` calls the missing `@repo/github-workflow` package.
  - `.husky/post-commit:10` calls the same missing package.
  - `.husky/post-checkout` reads a registry that does not exist.
  - `.husky/commit-msg` uses `pnpm dlx commitlint`, while `@commitlint/cli` is a root devDependency.
  - The pre-commit ilike scan (`scripts/check-unsafe-ilike.sh`) greps the whole repo, not the staged files.
- **The vitest version is pinned on purpose.** `pnpm-workspace.yaml:158` overrides
  vitest to `5.0.5` (with coverage and ui to match), so that is a pin, not lockfile
  drift. It carries no rationale comment. F0 T-0.6 records one, or opens a follow-up.
- **`docs/guides/test-performance.md` is stale.** It claims `turbo.json` caps `test`
  at concurrency 4 (it has a global `"concurrency": "10"`), that CI sets
  `VITEST_MAX_FORKS=4` (CI sets 1, and it is inert), and that configs extend the shared
  config (only admin does).

## 6. Proposed design

### 6.1 Phase map

| Phase | Doc | One-line goal | Tasks | Main metric moved |
|---|---|---|---|---|
| F0 | [phase-0-measurement-and-safety-rails](docs/phase-0-measurement-and-safety-rails.md) | Per-file duration artifacts, a CI timing tool, one worker-count helper used by every config, local caps, `test:changed`, hook and step hygiene, coverage on demand | 9 | G-9, G-10 (local), measurement for all |
| F1 | [phase-1-ci-quick-wins](docs/phase-1-ci-quick-wins.md) | Postgres durability off, build hash shared across shards (`--only`), correct turbo inputs, cached `test:integration`, Guards split in two, fixed per-job overhead | 7 | G-1, G-2, G-6, G-12 |
| F2 | [phase-2-flaky-tests](docs/phase-2-flaky-tests.md) | Fix every named flaky test, add a CI-only flake-hunt workflow, remove service-core `retry: 1`, adopt a flake rule | 9 | G-6, G-7 |
| F3 | [phase-3-delete-dead-tests](docs/phase-3-delete-dead-tests.md) | Delete or fix tests that cannot fail, never run, are always skipped or are programme-closure evidence; DB-skip wrappers fail loud | 8 | hygiene, G-8 |
| F4 | [phase-4-api-integration-diet](docs/phase-4-api-integration-diet.md) | Take the ~162 DB-free files out of the Postgres job (delete, table, or move to unit); strengthen permissive asserts with a ratchet guard | 7 | G-5, G-8 |
| F5 | [phase-5-parallel-integration](docs/phase-5-parallel-integration.md) | Template DB keyed by migration hash, per-worker clones namespaced per worktree/run, Redis isolation, N workers in CI and few locally, for all 5 suites | 8 | G-1, G-5, G-10 |
| F6 | [phase-6-deduplication](docs/phase-6-deduplication.md) | Tier-gate table test, entity CRUD contract suite, data-migration contract, table-driven twins, admin single-location rule | 8 | G-8 |
| F7 | [phase-7-guards-out-of-vitest](docs/phase-7-guards-out-of-vitest.md) | Pure source-scanning tests become `scripts/check-*.ts`; a `static` vitest project; a staged-file pre-commit guard runner; path-filtered `test:scripts` and bun | 8 | G-8, G-12, feedback latency |
| F8 | [phase-8-unit-runtime](docs/phase-8-unit-runtime.md) | `initApp` once, vitest projects per environment, lazy web i18n, opt-in admin MSW, `userEvent` without delay, slow unit files | 8 | G-2, G-8 |
| F9 | [phase-9-ci-orchestration](docs/phase-9-ci-orchestration.md) | Path filters with `skipped` accepted, duration-based sharding, final shard counts, coverage gate placement, close-out | 7 | G-3, G-4, G-5, G-8 |

**Order rationale.** F0 comes first because every later phase needs its
measurements and its safety rails. F1 is all CI config: cheapest work, biggest
wall-time win, lowest risk. F2 next, so later deletions and refactors are not
measured through flake noise. F3 and F4 delete work before F5, so F5
parallelises fewer files. F6 to F8 can run in any order. F9 sets shard counts,
which only makes sense once F5 and F8 have changed the durations.

### 6.2 Dependencies and parallelism

Only backward dependencies are allowed. No phase needs a later phase in order to be green.

```text
F0 ──┬─> F1 ──────────────────────────────┐
     ├─> F2                               │
     ├─> F3                               │
     ├─> F4 ──(soft)──> F5 ───────────────┼─> F9
     ├─> F6                               │
     ├─> F7                               │
     └─> F8 ──────────────────────────────┘
```

| Phase | Hard deps | Soft deps (better results, not required) | Can run in parallel with |
|---|---|---|---|
| F0 | — | — | — |
| F1 | F0 (T-0.1 reports, T-0.2 timing tool) | — | F2, F3, F6, F7, F8 |
| F2 | F0 (T-0.1, flake-hunt reuses the T-0.3 helper) | — | F1, F3, F6, F7, F8 |
| F3 | F0 (T-0.7 allowlist exists to shrink) | — | F1, F2, F4, F6, F7, F8 |
| F4 | F0 | F3 (fewer files to classify) | F1, F2, F3, F6, F7, F8 |
| F5 | F0 (helper, `globalPassThroughEnv`) | F1 T-1.1 (Postgres tuning), F4 (fewer files) | F6, F7, F8 |
| F6 | F0 | — | everything except F4 when touching the same api dirs (coordinate) |
| F7 | F0 | F1 T-1.7 (Guards split) | F1-F6, F8 |
| F8 | F0 | — | F1-F7 |
| F9 | F0 (duration artifacts), F5 (final integration durations), F8 (final unit durations) | F7 (scripts filter) | — |

Two phases may touch the same files: F4 and F6 both edit `apps/api/test/integration/{post,event,destination}`.
F4 owns that tree; F6 must not edit it until F4's PRs merge.

### 6.3 Deletion policy (applies to F3, F4, F6, F7, F8)

No test is deleted on a report's say-so. A deletion PR must do all of the following:

1. **Re-count.** Run the classification script or command named in the phase doc
   against current `origin/staging` (never the working tree), and paste the counts
   in the PR.
2. **Name the covering test, per deleted test (or per group of identical tests).**
   Name the test (`path > describe > it`) that still fails if the behaviour breaks.
   Accepted justifications when nothing covers it:
   - (a) **cannot fail**: the assertion is satisfied by any status, `expect(true)`,
     or a mock returning itself;
   - (b) **never runs in CI**: it is excluded from every config CI runs, or it is
     always skipped;
   - (c) **covered by the compiler**: `tsc` or a generated artifact already fails;
     name the artifact;
   - (d) **covered by a guard**: name the `scripts/check-*` script and its CI step;
   - (e) **the behaviour was retired**: name the commit or issue. For the
     HOS-1352 cutover the owner approved it (OQ-1 = delete).
3. **Mutation check on the covering test.** Break the behaviour in a scratch commit
   that is never pushed, for example by deleting the permission from the route or
   returning a different status. Show that the covering test fails. Run only that one
   file locally, using the T-0.3 helper caps, or run it on the T-2.9 flake-hunt
   workflow. Record the file and the result in the ledger.
   - A batch that deletes many identical tests needs one mutation per distinct
     behaviour, not one per test.
   - For (a), (b) and (c) no mutation is needed. Write `n/a (a)`, `n/a (b)` or `n/a (c)`.
4. **Re-measure.** Paste the per-file durations of the affected job from the T-0.1
   artifact, before and after.
5. **Coverage.** Batches that touch unit tests of api, web, admin, service-core or seed
   must run the on-demand coverage workflow (T-0.8). Each package must stay within
   G-11.
6. **Fill the phase's deletion ledger.** The table lives in the phase doc. Copy each
   PR's rows into a comment on the phase's Linear issue as well, because Linear is
   the record (CLAUDE.md).

Ledger columns (identical in every phase doc):

| Deleted / merged (path > test) | Category (D delete, M merge, V move, T table) | Justification (covering test, or a-e) | Mutation check (file, result) | PR |
|---|---|---|---|---|

### 6.4 Guard policy (applies to F0, F3, F4, F7)

A guard is a check that reads files and asserts a rule. It executes no product code.

**A guard qualifies for pre-commit** when all four hold:

1. Its scope is computable from the staged paths. It reads only staged files, or it
   runs only when a staged path matches its globs.
2. It finishes in **< 2 s** for a typical staged set, measured on the owner's
   machine, and in < 5 s when the whole repo is in scope.
3. It is deterministic. It uses no network, no database, no build output and no clock.
4. Its failure message names the file and the fix.

Everything else is **CI-only**: the Guards jobs. That includes guards that need a
diff base (`CI_BASELINE_SHA`), a build, the network, or more than 5 s.

**Wiring rule** (project `CLAUDE.md`, "Guards"): every guard that must run in CI is
**its own step** in a Guards job **and** is listed in `pnpm check:guards`. Being in
`check:guards` alone does NOT make a guard run in CI. F3 T-3.7 replaces the 21
`*-exit-ci-wiring` tests with one guard that enforces this rule mechanically.
Pre-commit runs guards through the F7 T-7.1 runner, never through `check:guards`,
which takes minutes.

**Porting rule.** A vitest test converted to `scripts/check-*.ts` carries over:

- its header comment, including "what this cannot see";
- a non-vacuity test under `scripts/__tests__/`: one fixture that must fail and one
  that must pass;
- an exported `run()`, so that tests call it instead of spawning `tsx` (report 05 E8).

### 6.5 Local test safety (owner requirement 2)

Context: the owner's machine has 16 cores and 62 GB of RAM, and it often runs
several worktrees, dev servers and agents at once. Full package suites have frozen
it before. The rules below are the defaults, and CI raises them explicitly.

| Knob | Local default | CI default | Override | Where |
|---|---|---|---|---|
| vitest workers per process (unit) | `min(3, configured)` | the config's `ci` value (today 3; F8 tunes it) | `HOSPEDA_TEST_MAX_WORKERS=<n>` (1-32). `VITEST_MAX_FORKS` stays as a deprecated alias | `resolveTestWorkers()` in `vitest.shared.config.ts` (T-0.3) |
| vitest workers per process (integration) | 1 until F5, then 2 | 1 until F5, then 3 | same | same helper, `kind: 'integration'` |
| turbo concurrency, `pnpm test` | 4 (already in the root script) | explicit `--concurrency=4` in `ci.yml` | `--concurrency` | root `package.json` |
| turbo concurrency, `pnpm test:integration` | **2** (T-0.4) | explicit `--concurrency=10` in `ci.yml` | `--concurrency` | root `package.json` |
| per-worker DB clones | ≤ 2 per suite (F5) | ≤ 3 per suite | follows the worker count | `@repo/test-db` (F5) |
| peak vitest workers, `pnpm test` | ≤ 4 × 3 = **12** | n/a | | G-9 |
| peak workers, `pnpm test:integration` | ≤ 2 × 2 = **4** | n/a | | G-10 |
| targeted runs | `pnpm test:changed` (T-0.5): one package at a time, `vitest related`, 2 workers | n/a | `--workers`, `--integration` | `scripts/test-changed.ts` |

Rules:

- **L-1. Never run a full package suite locally as part of any task in this epic.**
  Every verification command in the phase docs names specific files or one
  directory. Full suites run in CI or on the flake-hunt workflow (T-2.9).
- **L-2. A turbo passthrough list carries `HOSPEDA_TEST_MAX_WORKERS` (and the alias).**
  It goes in `globalPassThroughEnv`, so the override reaches vitest and does not
  change cache hashes (T-0.3).
- **L-3. Peak memory is measured by sampling the process group, not with `time -v` alone.**
  GNU `time` reports the largest single child, not the sum.
  `scripts/measure-test-rss.sh <cmd>` (T-0.9) samples `ps -o rss= -g <pgid>` every
  0.5 s and prints the peak RSS sum and the peak process count. `/usr/bin/time -v`
  output is recorded next to it as a secondary number.
- **L-4. Fixed local measurement subsets**, used before and after every phase that
  adds parallelism. Each runs from the repo root:
  - S1: `pnpm --filter @repo/payments exec vitest run fake-`: the 30
    `test/fake-*.test.ts` files; vitest's positional argument filters by filename
  - S2: `pnpm --filter hospeda-web exec vitest run test/lib/api` (41 files)
  - S3: `pnpm --filter hospeda-api exec vitest run test/middlewares` (61 files)
  - S4 (integration, from F5 on): `pnpm --filter @repo/verticals test:integration`
  - **Acceptance:** peak RSS sum ≤ baseline + 10%, and peak process count ≤ the cap in the table above.
- **L-5. Integration databases are namespaced per worktree and per run** (F5).
  F5 T-5.2 removes the need for `flock .hos1352-integration.lock` and states so in
  the guide.
- **L-6. Docs.** `docs/guides/test-performance.md` gets a rewritten "Machine-safety"
  section and a new "Running tests locally safely" section (T-0.6). A one-line pointer
  goes into the root `CLAUDE.md` Testing Standards, committed separately because the
  repo rule excludes CLAUDE.md from code commits.

### 6.6 Measurement protocol (every phase)

- **Before.** The phase's first task records:
  - `node --import tsx scripts/ci/ci-timings.ts --branch staging --event push --runs 10 --jobs <jobs the phase touches>`;
  - the per-file duration top 50 from the T-0.1 artifact of the latest green staging push;
  - L-4 subsets, when the phase adds parallelism.
- **After.** The same commands, over at least 5 green runs that include all of the phase's PRs.
- **Record.** Post both tables as a comment on the phase's Linear issue and paste them
  into the phase doc's "Measurements" section. CI noise has a CV of 17%, so the phase
  compares **medians of ≥ 5 runs**, never single runs.

### 6.7 PR conventions

- Titles: `[HOS-<phase-issue>] type(scope): description`. The phase issue numbers are
  allocated when Linear sub-issues are created; the phase docs use the placeholder
  `HOS-<Fn>`.
- **Moves the issue on open:** the Linear automation acts on any `HOS-N` in a title,
  at PR open as well as at merge (CLAUDE.md, "Closing a spec"). After opening and
  after merging, check the phase issue's state with `mcp__linear__get_issue`.
- Only the PR that completes a phase carries `Closes HOS-<Fn>` in its body.
  Intermediate PRs never carry a magic word.
- No `status-needs-smoke-*` label is expected: this epic changes CI and tests, not
  deployed behaviour. Exception: if F2 adds a test seam to product code, that PR
  needs `status-needs-smoke-local`.
- Each PR is staged file by file, uses Conventional Commits, and targets `staging`.
  None goes through an umbrella branch.

## 7. Data model / contracts

There are no database schema or migration changes and no API changes. The contracts
below are new test-infrastructure surfaces.

### 7.1 `resolveTestWorkers` (F0 T-0.3, `vitest.shared.config.ts`)

```ts
/** Input for resolveTestWorkers. */
export interface ResolveTestWorkersInput {
    /** Worker count when CI === 'true'. Positive integer. */
    readonly ci: number;
    /** Worker count wanted locally; clamped to LOCAL_WORKER_CAP (3). */
    readonly local: number;
    /** Process env, injectable for tests. Defaults to process.env. */
    readonly env?: Readonly<Record<string, string | undefined>>;
}
/** Output: the resolved count and where it came from (for the CI log line). */
export interface ResolveTestWorkersOutput {
    readonly workers: number;
    readonly source: 'HOSPEDA_TEST_MAX_WORKERS' | 'VITEST_MAX_FORKS' | 'ci' | 'local';
}
export function resolveTestWorkers(input: ResolveTestWorkersInput): ResolveTestWorkersOutput;
```

Precedence: `HOSPEDA_TEST_MAX_WORKERS` > `VITEST_MAX_FORKS` (deprecated) > `ci`
(when `CI === 'true'`) > `min(local, 3)`. An invalid value (not an integer from 1
to 32) throws when the config loads, with a message that names the variable.
The input is validated with Zod.

### 7.2 Environment variables (test-only; NOT in `@repo/config` env registry)

| Variable | Read by | Purpose | turbo |
|---|---|---|---|
| `HOSPEDA_TEST_MAX_WORKERS` | `resolveTestWorkers` | worker override | `globalPassThroughEnv` |
| `VITEST_MAX_FORKS` | same (deprecated alias, removed in F9) | back-compat | `globalPassThroughEnv` |
| `HOSPEDA_TEST_DB_PREFIX` | `@repo/test-db` (F5) | override of the namespace part (default `hospeda_it`) | `globalPassThroughEnv` |
| `HOSPEDA_TEST_RUN_ID` | set by globalSetup, read by workers | run namespace | not set by users |

These variables are read only by test configs and harness code. None of them is
read by `apps/*/src` or `packages/*/src`. So they stay out of the
`packages/config` env registry. If `scripts/check-env-usage.ts` (`env:check:usage`)
flags them, they are added to its test-only allowlist in the same PR. That check
is part of T-0.3 and T-5.1. Per the CLAUDE.md env workflow, nothing is set in Coolify.

### 7.3 Integration database naming (F5)

- Template: `hospeda_it_tpl_<migHash8>`.
  - `<migHash8>` is the first 8 hex characters of the sha256 over the sorted
    contents of `packages/db/src/migrations/**/*.sql`, `meta/_journal.json` and
    `migrations/extras/**`.
  - The template is shared by every suite and every worktree. That is safe because
    it is read-only and its name is keyed by content.
- Worker DB: `hospeda_it_<suite>_<wt6>_<run4>_w<poolId>`.
  - `<suite>` is one of `api`, `db`, `sc`, `seed` or `vert`.
  - `<wt6>` is the first 6 hex characters of sha1(`git rev-parse --show-toplevel`).
  - `<run4>` is 4 base36 characters.
  - Length is at most 40, well under Postgres' 63-character limit.
- Redis isolation: worker `n` uses Redis logical DB `n`, so `HOSPEDA_TEST_REDIS_URL`
  is rewritten to `.../<n>`, with `n ≤ 15`.

### 7.4 CI artifacts (F0 T-0.1)

- **What is written.** Every vitest invocation in `test-unit`, `test-integration` and
  the Guards `test:scripts` step writes `<pkg>/.vitest-report/report.json`. That is
  vitest's JSON reporter, alongside the default reporter.
- **What is uploaded.** Each job uploads them as artifact `vitest-report-<job>-<shard>`,
  kept for 14 days.
- **Cache hits.** A cached task writes no report (turbo outputs stay `[]`). The
  summary script prints the task as `cached`, not as `0 s`.

## 8. UX / UI behavior

None. Developer experience changes:

- pre-commit gets faster (dead steps removed) and catches more (the staged guards from F7);
- `pnpm test:changed` is new;
- local test runs are capped.

## 9. Acceptance criteria

### 9.1 Global acceptance criteria (close the epic)

- **AC-G1.** G-1 to G-12 are met. Each is measured per section 6.6 and recorded in
  section 9.2 and on HOS-2799.
- **AC-G2.** Every deletion ledger row in the phase docs has a justification, and
  every row that needs one has a mutation result.
- **AC-G3.** On-demand coverage (T-0.8) on the final `staging` HEAD is within G-11
  for every package listed in `ci.yml:1261-1276`.
- **AC-G4.** No guard exists only in `check:guards`. T-3.7's wiring guard is green
  and runs in CI.
- **AC-G5.** These all exit 0 on the owner's machine with the L-4 caps respected:
  - `pnpm test:changed --dry`
  - the four L-4 subsets
  - S4, run concurrently from two worktrees
- **AC-G6.** `docs/guides/test-performance.md` describes the final state (workers,
  concurrency, DB namespacing, `test:changed`, flake-hunt workflow) and has no stale claim.
- **AC-G7.** Every related Linear issue in section 13 is closed, or linked with a
  stated reason why it stays open.
- **AC-G8.** No hard `.skip`/`.only` exists anywhere in `apps/**` or `packages/**`
  test files, whether `.ts` or `.tsx`, under `test/` or colocated (T-0.7 guard,
  allowlist empty).

### 9.2 Metrics table (fill at close)

| Metric | Baseline | F1 after | F5 after | Close | Target |
|---|---|---|---|---|---|
| Push run wall (G-1) | 27-30 min | | | 9.1 min (n = 8) | ≤ 12 min |
| Full-miss PR wall (G-2) | 24-30 min | | | **44.6 min**; runner time 21.7 min | ≤ 15 min |
| Web-only PR wall (G-3) | ≈ G-1 | | | runner time 8.0 min (n = 13); wall 31.4 min | ≤ 10 min |
| Docs-only PR wall (G-4) | ≈ G-1 | | | runner time 4.5 min (n = 12); wall 7.9 min | ≤ 6 min |
| Slowest api integration leg (G-5) | 1550 s | | | **about 590 s**; test step about 504 s | ≤ 480 s |
| Timeout cuts / 150 runs (G-6) | 25 | | | 0 in 275 push runs | 0 |
| Reruns / 150 runs (G-7) | 15 | | | 1.1 (2 of 276, 0.7%) | ≤ 3 |
| Runner-min per push run (G-8) | ~143 | | | **192.8** on a full miss; 52.5 over all green pushes | ≤ 85 |
| Local `pnpm test` peak workers (G-9) | unbounded | | | 12 by config (4 x 3); not sampled at close | ≤ 12 |
| Local `pnpm test:integration` peak workers (G-10) | 5-7, shared DB | | | 4 by config (2 x 2), own databases; not sampled at close | ≤ 4 |
| Guards job wall (G-12) | 485 s | | | about 288 s (slower of the two) | ≤ 300 s each |
| api integration files | 528 | | | 494 | |
| Test files total | ~7,574 | | | 8,472 | |
| Coverage per package (G-11) | from T-0.8 | | | 16 of 18 packages met; **`notifications` -1.72 pt, `media` -1.14 pt** | ≥ floor and ≥ baseline - 0.5 |

### 9.3 Close-out record (T-9.7, 2026-12-30)

**How it was measured**

- Source: `ci.yml` runs on GitHub, first attempt of each run. Push window: 2026-12-16T16:38Z to
  2026-12-30T16:38Z, 276 runs (one still running when the data was read). PR runs: green ones
  created from 2026-12-22 to 2026-12-30.
- G-2, G-5, G-8 and G-12 are medians of the last 10 green runs where unit and integration tests
  really ran, with no turbo cache hit. G-1 is the case its definition asks for (unit from the
  cache, integration running), and only 8 runs in the window match it.
- "Runner time" is the critical path without queue: Changes, then Build plus the slowest test
  job, or the slowest guard or lint job if longer, then CI Pass. G-3 and G-4 are judged on it
  (owner decision, 2026-12-24). The queue is tracked in HOS-3223.
- Coverage comes from run 52103091004 (`staging` at `b74c1b4b95`, 2026-12-27), about 600 commits
  before this record.

**The two reruns (AC-F2-7, met)**

- Run 52002479814: attempt 1 was cancelled before any test failed.
- Run 51993089051: `ListingViewsWidget.test.tsx`, case "mounts one chart per present vertical".
  It is not the case T-2.3 fixed (the traffic cards). It was fixed the same day in `848aa61447`.

**Global acceptance criteria**

| AC | Status | Evidence |
|---|---|---|
| AC-G1 | **Not met** | G-2, G-5, G-8 and G-11 miss their targets. G-9 and G-10 rest on configuration, not on a new sample. The rest are met |
| AC-G2 | Met | Every row in the deletion ledgers of F3, F4, F6, F7 and F8 is filled in |
| AC-G3 | **Not met** | `notifications` and `media`, on the last available run; not measured on the final HEAD |
| AC-G4 | Met | `check-ci-guard-wiring` green on `e3fab1e208` |
| AC-G5 | Not repeated | `pnpm test:changed --dry` exits 0 today. The subsets were last measured on 2026-12-07 and 2026-12-13 |
| AC-G6 | Met | `docs/guides/test-performance.md` corrected in the PR that adds this record |
| AC-G7 | Met | HOS-1717, HOS-2792, HOS-2411, HOS-2155, HOS-1891 and HOS-1775 are Done. HOS-716 and HOS-99 stay in Backlog: broader than this epic (NG-7, NG-1). HOS-80 is In Review: this epic only retired its mitigation |
| AC-G8 | Met | `check-no-disabled-tests`: 8,472 files, empty allowlist |

**Follow-ups for what is not met**

- G-2 and the slowest unit shard (15.9 min of tests on pushes, against 15): HOS-3163, and
  HOS-3223 for the queue.
- G-5 and G-8: HOS-4537. The owner accepted API legs of 480 to 530 s on 2026-12-23 (HOS-2885).
- G-11: HOS-4538.

## 10. Risks (global; phase docs list their own)

- **R-1. Coverage silently drops through deletions.**
  - Mitigation: the deletion policy (section 6.3), coverage on demand (T-0.8), ledgers.
- **R-2. Parallel integration creates new flakes** (fire-and-forget handlers, global singletons, Redis).
  - Mitigation: F2 lands first.
  - F5 runs 10 flake-hunt repetitions before each suite flips.
  - Each suite flips in its own PR, with a one-line rollback (`maxWorkers` back to 1).
- **R-3. Path filters hide a regression** (F9).
  - Mitigation: full runs on push to `staging`/`main` and on PRs to `main`.
  - The filter definitions are tested.
  - A miss is caught post-merge on the push run.
- **R-4. Cached integration hides an input the tests read outside the package** (F1 T-1.3).
  - Mitigation: an inputs audit, `--force` on push to `main`, and a guard in F7.
- **R-5. Many small PRs collide with in-flight feature work in the same test dirs.**
  - Mitigation: delete in batches by directory, and rebase before merge.
  - F4 and F6 have explicit tree ownership (section 6.2).
- **R-6. The local caps slow developers down.**
  - Mitigation: the override is one env var, documented, and `test:changed` keeps
    runs small.
- **R-7. Measurement noise (CV 17%) masks small wins or regressions.**
  - Mitigation: medians of ≥ 5 runs (section 6.6).

## 11. Open questions / owner decisions

Each question carries options, tradeoffs and a recommended option. They are
batched here on purpose, to be decided one at a time.

**OQ-1. Fate of the HOS-1352 cutover tests. DECIDED: delete.** The cutover ran in prod on 2026-10-30.

The tests involved:

- `scripts/__tests__/cutover/*`: 18 files, 160 cases.
- `scripts/__tests__/cutover-db/*`: 5 files, 14 tests. CI step `ci.yml:1151-1158`;
  measured 0.9 min, plus a `git fetch`.
- `apps/api/test/integration/cutover-v6/*`: 5 files. `step-3-coverage-notice` takes 19 s wall.
- api unit `test/scripts/cutover-*-tsx-load`/`-exit`: median 15-20 s each.
- db `*-over-data` / `*-from-empty` tests for migrations that already ran in prod.
  Two of them (`cutover-passage-table-from-empty`, `b3-schema-over-data`) were each
  flaky once.

| Option | Tradeoffs |
|---|---|
| (a) Delete all of it, with `scripts/cutover*` | Saves ~1.5-3 min of runner time per run and removes the flakes. Loses the ability to rerun the cutover, which is one-shot and done. |
| (b) Path-filter: run only when `scripts/cutover*/**`, their tests or `packages/db/src/migrations/**` change, plus on PRs to `main` | Keeps the safety net while paying almost nothing day to day. Adds filter complexity. |
| (c) Keep as is | Costs the ~1.5-3 min on every run. |

**Decided 2026-12-06 (owner): (a) delete.** The cutover ran in prod five weeks ago and
there will be no rollback. F3 T-3.8 deletes the tests, the cutover scripts and services,
and the two CI steps; HOS-2365 and HOS-2115 are cancelled as obsolete when it merges.

**OQ-2. Per-worker databases or `isolate: false` for API integration speed. DECIDED: (a).**

| Option | Tradeoffs |
|---|---|
| (a) Per-worker template clones with `isolate: true` (F5) | ~2.5× from 3 workers, measured ratio pending. No change to module isolation. Needs the harness. |
| (b) `isolate: false` on the ~404 files that do not use `vi.mock` | Large import savings: 52-69 s vs 421 s on a 2026-06 api unit run. But 128 of 268 files failed in that experiment. The testDb singleton, `injectClock` and `injectPaymentProvider` module globals leak between files. |
| (c) Both, (b) only for a curated subset after (a) | Maximum speed, maximum complexity. |

**Decided 2026-12-06 (owner): (a) per-worker template clones, `isolate: true` kept.**
Revisit (c) only if G-5 is missed after F5.

**OQ-3. Path filtering mechanism (F9). DECIDED: (c).**

| Option | Tradeoffs |
|---|---|
| (a) `dorny/paths-filter` `changes` job gating jobs | Explicit globs, and the jobs never spin up. Globs must be maintained; mitigated by T-9.1's filter test. |
| (b) `turbo run --affected` (`TURBO_SCM_BASE`) | Uses the real package graph. It cannot skip the job itself, so runners still start (~2 min each) along with the Postgres service. It also does not cover non-package paths (`scripts/`, `.github/`). |
| (c) (a) for job gating, plus the turbo cache (F1 T-1.3) for in-job skipping | Best of both, two mechanisms. |

**Decided 2026-12-06 (owner): (c)** `dorny/paths-filter` gates jobs, the turbo cache skips
unchanged packages inside them, and pushes to `staging`/`main` always run everything.

**OQ-4. Final shard counts and runner-minute budget. DECIDED: (b).** The repo is public, so
hosted minutes are free (`ci.yml:3-12`), but more shards add ~2 min of fixed cost each.

| Option | Tradeoffs |
|---|---|
| (a) Minimise wall time: api 4 shards × 3 workers, unit 5 | Fastest. Runner-minutes fall less. |
| (b) Balance: decide from F5/F8 data. Each leg ≤ 8 min and ≥ 60% of time spent in tests (setup overhead counted) | Meets G-1 and G-8. Needs the data. |
| (c) Minimise runners: api 2, unit 4 | Fewest runners. Risks G-1. |

**Decided 2026-12-06 (owner): (b).** Today's shard counts stay until F9; T-9.3 sets the
final counts from the measured F5/F8 table. Keep in mind the ~20 concurrent hosted runners
shared by every open PR: fewer runners per PR means less queueing.

**OQ-5. Coverage gate placement. DECIDED: (a) + (b).** Coverage runs today only on pushes to `main` and PRs to `main` (HOS-613).

| Option | Tradeoffs |
|---|---|
| (a) Keep as is, plus the on-demand dispatch (T-0.8) | Cheap staging PRs. Drops are found at promotion. |
| (b) Add a weekly scheduled coverage run on `staging` that opens an issue on a drop | Earlier signal at low cost. |
| (c) Coverage on every staging PR | The v8 run is ~3× slower, so G-2 and G-3 fail. |

**Decided 2026-12-06 (owner): (a) + (b).** The promotion gate stays, T-0.8 adds the
on-demand dispatch, and T-9.4 adds the weekly staging run that opens an issue on a drop.

**OQ-6. The DB-free API integration smoke files (F4). DECIDED: (a).** There are ~126 files in
post/event/destination and ~36 elsewhere.

| Option | Tradeoffs |
|---|---|
| (a) Delete the permissive mirror files, replace them with one exact-value `http-contract.table.test.ts` in the unit suite, and move the rest with real asserts to unit | Largest saving. Behaviour stays covered by exact assertions. |
| (b) Move all 178 to the unit suite unchanged | Saves the Postgres-job time, but keeps ~350 tests that cannot fail and adds them to the unit shards. |
| (c) Keep them, strengthening asserts in place | No time saved. |

**Decided 2026-12-06 (owner): (a).** F4 deletes the permissive mirrors (each in the
ledger with its covering row in `http-contract.table.test.ts`), moves the behavioural
DB-free files to unit, and adds the permissive-assert ratchet.

**OQ-7. Is the Playwright e2e suite (`e2e-pr.yml`) in scope? DECIDED: (c).**

| Option | Tradeoffs |
|---|---|
| (a) Out of scope | Smaller epic. The visual flake (4 of 6 e2e failures) stays. |
| (b) Flake fixes only (F2 T-2.7) | Fixes the noisiest e2e failure cheaply. |
| (c) Flakes plus path filters and Postgres tuning for e2e (F9 T-9.6) | e2e median is 1171 s; skipping it on docs-only PRs helps G-4 if e2e is a required check. |

**Decided 2026-12-06 (owner): (c).** e2e is not a required check (no branch protection,
not part of `ci-pass`), but it holds a runner ~20 min per PR and merges usually wait for
it, so T-2.7 and T-9.6 are both in scope.

**OQ-8. Home of the per-worker DB harness (F5). DECIDED: (a).**

| Option | Tradeoffs |
|---|---|
| (a) New test-only workspace package `@repo/test-db` | Precedent: `@repo/test-clock`, which is test-only and a devDependency. One implementation for 5 suites. |
| (b) Shared files under `scripts/test-db/`, imported by relative path | No new package. Relative imports across packages are brittle with aliases, and `scripts/` is not a workspace member. |
| (c) Inside `packages/db/test/` | No new package. But api, service-core and seed would import test files of another package. |

**Decided 2026-12-06 (owner): (a)** a new private, test-only `@repo/test-db` package,
following the `@repo/test-clock` precedent.

**OQ-9. Retire the `*-exit-ci-wiring` tests (F3 T-3.7). DECIDED: (a).** These 21 files encode
HOS-1352 programme-closure evidence: `LISTA:B10 clause …` titles and a parser of
`.specs/HOS-1352-*`.

| Option | Tradeoffs |
|---|---|
| (a) Replace with one CI-wiring guard | -7.4k lines and -242 cases. The HOS-1352 audit trail stays in git history. |
| (b) Keep | No savings. |

**Decided 2026-12-06 (owner): (a).** The HOS-1352 B-piece clause IDs are no longer
audited; T-3.7 replaces the 21 files with one CI-wiring guard.

## 12. Implementation notes

### 12.1 Report claims found wrong or imprecise (corrected in this spec)

1. **Report 01/04 say admin honours `VITEST_MAX_FORKS=1` in CI.** It very probably
   does not: turbo strict env strips the variable, because it is in no
   env/passthrough list. Admin probably runs 3 workers, and the ci.yml setting is
   inert. T-0.3 verifies.
2. **Report 01/04 say "web hard-codes 3; only admin reads the env var".** In fact
   16 configs hard-code 3, and about 16 more set nothing. Those get vitest's default
   of parallelism minus one, which is 15 workers locally. This is the main
   local-safety hazard and none of the reports names it.
3. **"api global-setup hard-codes `hospeda_api_integration_test`".** The default is
   fixed, but `HOSPEDA_TEST_DATABASE_NAME` overrides it (HOS-2679, `global-setup.ts:60-71`).
   The real gaps are:
   - 4 different override variable names;
   - verticals has no override at all;
   - turbo strips 3 of the 4 overrides;
   - api and db share one variable.
4. **Report 03 C-1 and HOS-2155 say to delete `apps/api/test/e2e`.** Deleting the
   whole directory would break the integration suite (its setupFiles and 357 imports
   live there) and `e2e-nightly.yml:255`. Only the 11 test files plus `setup.test.ts`
   can go. `setup/` and `helpers/` stay, or move to `test/integration/` (F3 T-3.1).
5. **Report 03 C-3 claims a `describe.skipIf(true)` block in
   `routes/user-bookmark/checkBulkAndNotesAndCount.test.ts`.** No such block exists.
   Lines 556-558 are a stale comment, and those tests run.
6. **Report 03 C-3 lists `expect(true).toBe(true)` in `integration/post/middleware-interactions`
   and `integration/post/headers-required`.** Neither file contains it. The real list
   is 8 files:
   - `apps/api/test/e2e/setup.test.ts`
   - `apps/api/test/e2e/flows/owner/registration-trial.test.ts`
   - `apps/api/test/integration/cross-cutting/lifecycle-public-endpoints.test.ts`
   - `apps/api/test/lib/mcp/bind-tool.test.ts`
   - `apps/api/test/routes/media/admin/search-stock.test.ts`
   - `apps/api/test/routes/exchange-rates/convert.test.ts`
   - `packages/service-core/test/services/userBookmark/userBookmark.helpers.test.ts`
   - `packages/feedback/test/hooks/useFeedbackSubmit.rtl.test.tsx`
7. **Report 05 C8 lists hard skips in service-core `plan-migration-exits*` and seed `cli-data-migrations`.**
   None exist there. The real hard skips are the 4 `.tsx` files in section 5.3. All of
   them escape the CI step because it only greps `*.test.ts`.
8. **Report 01 asks to confirm the lockfile because vitest 5.0.5 ≠ `^5.1.0`.** This is
   not drift: it is an intentional `pnpm-workspace.yaml:158` override, with no
   rationale recorded.
9. **Counts in report 05 are off by a few.** These are minor, but each phase re-counts:
   - `isServiceTestDbAvailable` appears in 343 files, not 338.
   - There are 22 `permission-hos<digits>` files plus 2 `host-trade-hos376`
     permission files, not "23 (+1)".
10. **Report 01 names the `AllianceClaimBanner` timer flake as a candidate.**
    `3273ccc022` fixed it on 2026-12-02 by clearing the reload timer. It only needs
    verifying (T-2.6).
11. **`docs/guides/test-performance.md` is stale** in three places (section 5.3).
12. **Report 02 says that in CI `pnpm test:integration` "runs them concurrently" at
    turbo concurrency 10.** That is correct for CI. Locally the same root script does
    the same, which is a local-safety issue, not only a CI fact.

### 12.2 Things this spec deliberately does not do

- **It does not change `test` → `dependsOn: ["build"]`.** A `@repo/schemas` change
  invalidating ~21 packages is correct behaviour: the dependents really consume the
  changed code. The real waste was the rebuild per shard, which F1 T-1.2 fixes.
- **It does not move integration tests to `isolate: false`** (OQ-2 = per-worker databases).

## 13. Linear

Canonical tracking: **HOS-2799** (epic; team Hospeda). One sub-issue per phase,
one sub-issue per task.

Related issues to absorb or link:

| Issue | Title (abridged) | Relation |
|---|---|---|
| HOS-1717 | Flake: purge-on-request-route.test.ts:199 (TEST:V8a:10), the push arrives before the response | absorbed by T-2.1 |
| HOS-2792 | Flaky: purge-on-request finds PURGED too early | absorbed by T-2.1 (close both; HOS-2004 is a known duplicate) |
| HOS-2411 | ListingViewsWidget traffic-card test unstable because of the 1 s wait in CI | absorbed by T-2.3 |
| HOS-2155 | Retire the old API e2e suite (`apps/api/test/e2e`) | absorbed by T-3.1, with the correction in section 12.1 item 4 |
| HOS-716 | 397 tests mock a whole workspace module | linked; new mocks in this epic follow its rule (NG-7) |
| HOS-99 | Audit and raise test coverage | linked; NG-1 |
| HOS-80 | Radix focus-trap loop behind the admin OOM / `VITEST_MAX_FORKS` | linked; T-0.3 and T-8.6 retire the mitigation |
| HOS-1891 | Integration include widened to the whole tree | linked; F4 reverses its side effect (DB-free files in the Postgres job) |
| HOS-1775 | Integration job sharded into a matrix | linked; F9 sets the final matrix |
