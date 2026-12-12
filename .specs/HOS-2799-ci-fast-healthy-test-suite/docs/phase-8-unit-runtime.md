# F8. Unit runtime

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F8>`.
Hard dependency: F0, which provides the per-file reports and the worker helper.

## Goal

Cut the import and setup share of unit runtime without deleting tests. The measured
problem: on a full miss, service-core unit time is 92% import, admin setup is 47%, and
web and api are dominated by per-file bootstrap (report 01, appendix).

## Rationale

- **The unit suite costs more than an hour of summed wall time on a full miss**
  (measured): web 4172 s, api 3073 s, service-core 3072 s and admin 1662 s.
- **`initApp()` is created per file, or per test** (E): 307 api unit files call it, 40 of
  them in `beforeEach` (report 03 E).
- **jsdom is loaded for tests that do not need a DOM** (E): 732 web and 163 admin files
  could run in node; admin has 231 redundant jsdom directives (report 04 D).
- **web loads i18n eagerly** in its global setup (report 04 D2): every file pays the full
  locale bootstrap.
- **admin starts MSW for every file**, but only 17-21 of 592 files use it (report 04 D3).
- **userEvent runs with its default delay** (report 04 D4), adding real time per
  interaction.
- **The slowest unit files spawn `tsx` subprocesses:** scripts tsx-load tests take 15-20 s
  each, and `social-drafts` 31 s and `menu-file-gate` 30 s (measured top list).

## Scope: files to touch

- `apps/api/test/**` (initApp placement) and `apps/api/test/setup*.ts`.
- `apps/web/vitest.config.ts`, `apps/web/test/setup*.ts`.
- `apps/admin/vitest.config.ts`, `apps/admin/test/setup*.ts`.
- The slow files, named by the T-0.1 top-50.
- `scripts/check-user-event-delay.ts` (new ratchet) and the `ci` worker values in configs.

## Design

### T-8.1 `initApp` once per file

- **Codemod:** move `initApp()` from `beforeEach` to `beforeAll` where the tests do not
  mutate app-level state. Mocks reset per test with `vi.clearAllMocks`, which does not
  need a new app.
- **When a test needs a fresh app**, keep `beforeEach` with a comment giving the reason.
- **Prefer mounting only the sub-router** under test (`new Hono().route(path, router)`)
  where the file tests one router and no global middleware. Follow the `hops-api-hono`
  conventions for subrouter tests.
- **Measure** api unit summed wall time before and after.

### T-8.2 node/jsdom split for web and admin

- **Two projects per app:**
  - `unit-node`: `environment: 'node'`, matching `*.test.ts` that do not import from
    `@testing-library/*` or touch `window`/`document`;
  - `unit-dom`: jsdom, matching `*.test.tsx` and an explicit list.
- **The classification** is a one-off script: grep for DOM APIs and RTL imports. A test
  that fails under node moves to dom.
- **Remove the 231 redundant `@vitest-environment jsdom` directives** in admin.
- **Both projects run in the same turbo `test` task**, so sharding still applies.

### T-8.3 Lazy i18n in web

Replace the eager locale bootstrap in the web setupFile with one of:

- a lazily initialised module that loads a locale on first `t()` call;
- a per-test helper `withLocale('es')` for tests that render text.

Verify that the snapshot and text assertions still pass: run the affected files alone.

### T-8.4 Opt-in MSW in admin

1. **First,** set `onUnhandledRequest: 'error'` in the shared MSW server, so any file
   that silently depended on a handler fails visibly. Fix those files.
2. **Then** move `server.listen()` from the global setup to a helper `useMsw(handlers)`,
   called only by the 17-21 files that use it.
3. **Mutation:** a file that uses MSW without the helper fails with the unhandled request
   error.

### T-8.5 userEvent without delay + ratchet

- **Codemod:** `userEvent.setup()` → `userEvent.setup({ delay: null })` across web and
  admin.
- **`scripts/check-user-event-delay.ts`** fails on a new `userEvent.setup(` call without
  `delay:`, against a frozen shrink-only baseline. It is pre-commit eligible.

### T-8.6 Tune CI workers per package

- **Measure first.** With the F0 reports, compare per-package wall time at the current
  `ci` worker value (3) with flake-hunt runs at 2 and 4, for web, admin and service-core.
- **Set each config's `ci` value** to the fastest setting with 0 failures in 10
  repetitions.
- **admin's HOS-80 OOM history:** verify memory with the runner memory log (T-5.7
  pattern) before raising admin above 3. Close or update HOS-80 accordingly.
- **Local values stay ≤ 3** (the helper enforces this).

### T-8.7 Slowest files

For each file in the T-0.1 top-20 that takes > 10 s:

- **Subprocess spawns of `tsx`** (scripts tsx-load, `-exit` tests): import the script's
  exported `run()` and call it in-process. Keep exactly one smoke test per script that
  really spawns it, if the spawn is what is being tested (exit codes).
- **Large fixture setups:** build them once in `beforeAll`.
- **`social-drafts` and `menu-file-gate`:** profile with `--reporter=verbose` locally,
  one file, and fix the dominant cost.
- **Split huge files only** when one file alone sets a shard's floor after the fixes.

### T-8.8 Re-measure and close

Measure the unit shard medians on a full miss, the summed wall time per package and the
L-4 subsets.

## Acceptance criteria

- **AC-F8-1.** api: `rg -c "beforeEach\(.*initApp" apps/api/test` falls to the documented
  exceptions only. api unit summed wall time on a full miss falls by ≥ 20% (target, E).
- **AC-F8-2.** web and admin have `unit-node` and `unit-dom` projects. No admin file
  carries a redundant jsdom directive.
- **AC-F8-3.** web no longer loads locales in global setup, and its unit summed wall time
  falls. Record the number.
- **AC-F8-4.** admin MSW is opt-in, with `onUnhandledRequest: 'error'`, and the mutation
  fails.
- **AC-F8-5.** `check-user-event-delay` runs in CI and its baseline only shrinks.
- **AC-F8-6.** No unit file in the T-0.1 report takes > 20 s, except allowlisted ones
  with a reason.
- **AC-F8-7.** The slowest unit shard on a full miss is ≤ 12 min (spec G-2 component).
  Every config's `ci` worker value has a recorded measurement.
- **AC-F8-8.** The L-4 subsets S2 and S3 are not worse than the T-0.9 baseline + 10% peak
  RSS.

## Risks and mitigations

- **R-F8-1. `beforeAll` app reuse leaks state between tests.**
  - Mitigation: only where tests do not mutate app state; flake-hunt with shuffle on the
    touched directories.
- **R-F8-2. Node classification misplaces a file**, which then fails under node.
  - Mitigation: the failure is loud; move the file to dom.
- **R-F8-3. Raising CI workers OOMs admin** (HOS-80).
  - Mitigation: measured, with the memory log, and a rollback to 3.

## Rollback

Per PR. The worker values are single numbers in the configs.

## Local-resource impact

Positive. Fewer jsdom environments and lazy setup lower the per-worker memory. The local
worker caps are unchanged.

## Staging-mergeability

Each task is its own PR, green on its own.

## PR plan

1. `[HOS-<F8>] test(api): create the app once per file` (T-8.1)
2. `[HOS-<F8>] test(web,admin): split node and jsdom projects` (T-8.2)
3. `[HOS-<F8>] test(web): load i18n lazily in tests` (T-8.3)
4. `[HOS-<F8>] test(admin): make MSW opt-in and fail on unhandled requests` (T-8.4)
5. `[HOS-<F8>] test(web,admin): userEvent without delay, with a ratchet` (T-8.5)
6. `[HOS-<F8>] test: speed up the slowest unit files` (T-8.7)
7. `[HOS-<F8>] ci(test): tune CI workers per package from measurements` (T-8.6)
8. `[HOS-<F8>] chore(test): close unit runtime with measurements` (T-8.8). The last PR carries `Closes HOS-<F8>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-8.1 | `initApp` once per file / sub-router mounting | M | T-0.1 |
| T-8.2 | node/jsdom projects for web and admin | L | T-0.3 |
| T-8.3 | Lazy i18n in web tests | M | — |
| T-8.4 | Opt-in MSW in admin | M | — |
| T-8.5 | userEvent `delay: null` + ratchet | S | — |
| T-8.6 | Tune CI workers per package | M | T-2.9, T-8.2 |
| T-8.7 | Slowest files (in-process `run()`) | M | T-0.1 |
| T-8.8 | Re-measure + close | S | T-8.1 to T-8.7 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-8.1 | one directory at a time: `pnpm --filter hospeda-api exec vitest run test/routes/<dir>` |
| T-8.2 | `pnpm --filter hospeda-web exec vitest list --project unit-node` (lists, no run); then one directory per project |
| T-8.3 | `pnpm --filter hospeda-web exec vitest run test/lib/api` (S2) |
| T-8.4 | the 17-21 MSW files, one directory at a time |
| T-8.5 | `pnpm check:user-event-delay` |
| T-8.6 | flake-hunt `repeat=10` per worker setting |
| T-8.7 | each file alone |

**Definition of done for every task:** its ACs are met and the before/after numbers are
posted.

## Measurements

**Method.** Each cell sums vitest's per-package `Duration` line over the 5 unit shards
of one CI run that missed the turbo cache. The share is that line's breakdown,
weighted by duration. The script is a one-off and is not committed. The first column
is the spec's original number; it was measured differently and is kept for
reference. Compare the two same-method columns instead.

- **Before F8**, full miss, no coverage: PR runs 48918903688 and 48905252203 (staging
  at 2026-12-12 02:00, before #5153).
- **After F8**, full miss, no coverage: PR run 48943861609 (#5161, the last F8 code PR,
  on top of the other five).

| Package | Spec "before" | Before F8 | After F8 | Change | Dominant share before → after | `ci` workers |
|---|---|---|---|---|---|---|
| web | 4172 s | 4199–4567 s | 3834 s | −9 to −16% | import 48%, setup 18%, environment 14% → import 59%, setup 9% | 3 |
| api | 3073 s | 4373–4757 s | 3977 s | −9 to −16% | import 81% → import 80% | 3 (not hunted) |
| service-core | 3072 s | 3004–3276 s | 3068 s | ≈ 0 (untouched) | import 92% → 91% | **4** |
| admin | 1662 s | 3266 s | 1894 s | **−42%** | setup 68%, environment 13% → import 53%, environment 10% | 3 |

Packages that F8 did not touch (service-core, seed, db) stay flat between the two
columns, so the drops above are F8's, not runner noise.

**Unit shards (wall time per job).** Before F8, the slowest shard took 22–23 min on
every full-miss PR run from 2026-12-11 22:00 to 2026-12-12 02:30. After F8 (run
48943861609), the shards took 15:55, 16:24, 16:30, 16:48 and 17:43. The slowest
shard went from about 23 min to 17:43 (−23%). A coverage run on staging (48946559112
against 48862401068) agrees: summed shard time fell 23% and the slowest shard went
from 34:10 to 30:15.

**Files over 20 s** (durations.csv, all packages):

| | Before F8 | After F8 |
|---|---|---|
| Without coverage | 7 (run 48918903688) | 1 (run 48943861609) |
| With coverage | 31 (run 48862401068) | 10 (run 48946559112) |

- **The one file left without coverage** is
  `apps/api/test/routes/media/protected-upload-entity-listing-access.test.ts`, at 20.3 s.
  Its time goes on one cold import of the full app graph, which is the import cost
  described under AC-F8-7. It is allowlisted for that reason.
- **With coverage**, the two `qr-center-logo` files are the worst (89 s and 40 s). Their
  cost is image decoding under the coverage transform.

### T-8.6 worker hunts

Flake-hunt `repeat=10`, one package per run, at `ci` 2, 3 and 4. Values are vitest
`Duration` per attempt.

| Package | 2 workers | 3 workers | 4 workers | Chosen |
|---|---|---|---|---|
| service-core | 0/10 failed, median 1196 s | 0/10, 1027 s | 0/10, 899 s | **4** (fastest with 0 failures) |
| web | median 1590 s | 1425 s | 1223 s, **1 real flake** | 3 |
| admin | 0/10, 667 s | 0/10, 526 s | 0/10, 450 s | 3 (no memory log yet) |

The runs are 48947819885, 48943945988 and 48950827460 (service-core); 48956845575,
48953554655 and 48960171176 (web); and 48965128670, 48963485251 and 48966970140
(admin).

- **web fails every attempt at every worker count, on one file:**
  `test/lib/public-redirect-paths.guard.test.ts`. The cause is the hunt's environment,
  not a flake. The test imports `apps/api/src/...`, which needs `@repo/verticals`.
  The hunt builds only web's own dependencies, so that package is never built. The
  file passes in the normal unit shards. Leaving that file out, web at 4 workers had
  one real failure in 10:
  `test/components/host/PropertyCardMenu.test.tsx > closes on Escape again once the
  failed action is no longer in flight`. So web stays at 3.
- **admin stays at 3.** It was green at 4 workers, but the hunts do not log memory.
  The HOS-80 rule asks for a runner memory log (the T-5.7 pattern) before raising
  admin above 3.
- **The hunts run one package alone.** The unit shards run `turbo --concurrency=4`, so up
  to four packages share the runner's 4 vCPUs at once. The isolated gain for
  service-core is an upper bound.

### L-4 subsets (AC-F8-8)

The subsets are measured with `scripts/measure-test-rss.sh` on the owner's machine.

| Subset | T-0.9 baseline | Pre-F8 (5212f8ed9f), same files | After F8 |
|---|---|---|---|
| S2 web `test/lib/api` | 2012 MB, 7 procs, 32.6 s (41 files) | — | 1730 MB, 7 procs, 33.6 s (44 files) |
| S3 api `test/middlewares` | 2698 MB, 8 procs, 45.2 s (61 files) | 2902–3117 MB, 52–57 s (67 files) | 2904–3230 MB, 50–54 s (67 files) |

- **S2** is 14% below its baseline.
- **S3** is above baseline + 10%, but F8 did not cause it. On the same 67 files, the
  pre-F8 commit falls in the same range. The growth comes from the 6 files added to
  `test/middlewares` after T-0.9.

### Outcome per acceptance criterion

- **AC-F8-1: not met.**
  - Met: `initApp` is created in `beforeEach` only in the 8 documented files.
  - Not met: the ≥ 20% api target. T-8.1 saved about 9 s of 3073 s, and api fell 9–16%
    in total. The api cost is import: 80% of its time is loading the module graph,
    once per file, and moving `initApp` does not touch it.
  - Follow-ups: mount sub-routers instead of the full app, and trim the import graph.
- **AC-F8-2: met.** web has 1003 node and 636 dom files, and admin 225 node and 378
  dom. The 237 redundant admin directives are gone.
- **AC-F8-3: met.** web no longer loads locales in global setup. S2 went from about
  38 s to 24–27 s together with T-8.2.
- **AC-F8-4: met.** The 14 MSW files use `setupMsw()`, and the mutation failed
  16 tests.
- **AC-F8-5: met.** The baseline has 2 admin freeze-card files; removing them is a
  follow-up.
- **AC-F8-6: met with one allowlisted file** (above).
- **AC-F8-7: shard target not met.** The slowest shard on a full miss is 17:43,
  against a target of ≤ 12 min. Every `ci` worker value is now recorded. What remains
  is import time (service-core 91%, api 80%, web 59%), which this phase's levers do
  not reach. Duration-balanced sharding (F9) and import-graph work are the follow-ups.
- **AC-F8-8: met for F8's part.** S2 is better. S3's growth predates F8.

## Deletion ledger

F8 deletes no tests. Spawned smoke tests replaced by in-process calls are listed here as
M (merged), with the remaining spawn test named.

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| — | — | No test was deleted or merged. T-8.7 removed per-test `vi.resetModules` re-imports and kept every `it` and `expect`. | — | #5160 |
