# Test Performance Guide

> SPEC-188 — Vitest Test-Suite Performance (Track A implemented; Track B in progress)

## Machine-Safety Concurrency Cap (SC-3)

### The problem

leo-laptop (16 cores / 62 GB) hangs and requires a hard reboot when too many
test processes run in parallel. Peak concurrent test processes is the product
of two numbers: the turbo concurrency (packages running at once) times the
vitest workers per package. The old layout had up to 19 packages at once, each
spawning 3 forks, which is 57 child processes. That saturated the machine.

### The formula

```
safe_ceiling = cores - 4 = 16 - 4 = 12
turbo_concurrency x vitest_workers = 4 x 3 = 12
```

Four cores stay free for the OS, the IDE, dev servers and turbo itself. The
machine often runs several worktrees and agents at the same time, so treat 12 as
the budget for everything, not for one command.

### Knobs

| Knob | Local default | CI default | Override | Where |
|---|---|---|---|---|
| vitest workers per process (unit) | `min(local, 3)`, 3 at most | the config's `ci` value, used only when `GITHUB_ACTIONS === 'true'` | `HOSPEDA_TEST_MAX_WORKERS=<1-32>`. `VITEST_MAX_FORKS` is a deprecated alias that only works when vitest runs directly | `resolveTestWorkers()` in `vitest.shared.config.ts` |
| vitest workers per process (integration) | 1 for `hospeda-api`, `@repo/db`, `@repo/seed`, `@repo/verticals` (`fileParallelism: false`). `@repo/service-core` uses the helper (`local: 2`) | the same four stay at 1. `@repo/service-core` takes its `ci` value (3) | `HOSPEDA_TEST_MAX_WORKERS` (service-core only) | each `vitest*integration*.config.ts` |
| turbo concurrency, `pnpm test` | 4 | `--concurrency=4` in `ci.yml` | `--concurrency` | root `package.json` |
| turbo concurrency, `pnpm test:integration` | 2 | `--concurrency=10` in `ci.yml` (packages leg) | `--concurrency` | root `package.json` |
| peak vitest workers, `pnpm test` | 4 x 3 = 12 | n/a | | |
| peak workers, `pnpm test:integration` | at most 2 x 2 = 4 | n/a | | |
| targeted runs | `pnpm test:changed`: one package at a time, `vitest related`, 2 workers | n/a | `--workers` (up to 3), `--integration` | `scripts/test-changed.ts` |

Things that are easy to get wrong:

- **`CI=true` does not select the CI worker count.** Developers prefix `CI=true`
  on local commands because pnpm has no TTY. Only `GITHUB_ACTIONS === 'true'`
  selects the `ci` value, so a local `CI=true` run keeps the cap of 3.
- **`VITEST_MAX_FORKS` has no effect under turbo.** Turbo 2.x strict env mode
  drops any variable that is in no env list. `ci.yml` used to set it (to 1, in
  the unit job) and it did nothing. The knob that works is `HOSPEDA_TEST_MAX_WORKERS`, which `turbo.json`
  lists in `globalPassThroughEnv`. That list passes the value to vitest without
  changing task cache hashes.
- **An invalid override fails loudly.** A value that is not an integer from 1 to
  32 throws when the config loads, so a typo stops the run.
- **Every config goes through the helper.** `pnpm check:vitest-worker-cap` fails
  a config that writes a numeric `maxWorkers`. Configs that set
  `fileParallelism: false` run one file at a time and are exempt.
- **CI proves its worker count.** On GitHub Actions the helper logs
  `[test-workers] <config>: <n> (<source>)` once per config.
- **`turbo.json` has no per-task concurrency.** It has one global
  `"concurrency": "10"`. The 4 and the 2 come from the root scripts' `--concurrency`
  flags, so a bare `turbo run test` ignores them.

### Where the caps live

- **vitest workers**: `resolveTestWorkers({ ci, local, configPath })` in
  `vitest.shared.config.ts`. Each config sets
  `maxWorkers: resolveTestWorkers({...}).workers` itself. Most configs are
  standalone: only `apps/admin` extends `sharedTestConfig` through `mergeConfig()`.
  Precedence is `HOSPEDA_TEST_MAX_WORKERS`, then `VITEST_MAX_FORKS`, then `ci` (GitHub
  Actions only), then `min(local, 3)`.
- **turbo concurrency**: the `--concurrency` flag in the root `test`,
  `test:watch`, `test:coverage` and `test:integration` scripts.
- **CI**: `.github/workflows/ci.yml` passes `--concurrency` explicitly on each
  turbo call. It sets no worker variable.

### Overriding locally

On a beefier machine you can raise the worker count for one command:

```sh
HOSPEDA_TEST_MAX_WORKERS=6 pnpm --filter @repo/payments exec vitest run fake-
```

Only do this for a targeted run. Raising the value on a root `pnpm test` while other
worktrees run dev servers multiplies by the turbo concurrency and is how the machine
froze before.

---

## Running tests locally safely

Rule L-1: **never run a full package suite locally.** Full suites run in CI.
`apps/api` alone has thousands of tests, and a single package run can occupy the
whole machine for several minutes. Every local check names specific files or one
directory.

### What to run

1. **The tests related to your change**, which is the default:

   ```sh
   CI=true pnpm test:changed            # one package at a time, 2 workers
   CI=true pnpm test:changed --dry      # print the plan as JSON, run nothing
   CI=true pnpm test:changed --workers 3 --integration
   ```

   It diffs against the merge-base with `origin/staging` (run
   `git fetch origin staging` first), adds staged and unstaged changes, maps each
   file to its workspace package and runs `vitest related` there. Files that no
   package owns are listed and not run. `scripts/` runs on `scripts/vitest.config.ts`.
   Integration tests are left out unless you pass `--integration`.
2. **One file or one directory**, when you know what you touched:

   ```sh
   CI=true pnpm --filter @repo/payments exec vitest run test/fake-clock.test.ts
   CI=true pnpm --filter hospeda-api exec vitest run test/middlewares
   CI=true pnpm exec vitest run --config scripts/vitest.config.ts __tests__/<file>.test.ts
   ```

3. **Measure before you raise anything.** The sampler sums the memory of the whole
   process group, because GNU `time -v` reports only the largest single process:

   ```sh
   bash scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-
   # stderr: peak_rss_mb=... peak_procs=... wall_s=...
   #         time_max_rss_mb=...   (from /usr/bin/time -v, or "unavailable")
   ```

   It samples every 0.5 s, keeps your command's stdout clean and returns the
   command's own exit code. Use it on the fixed subsets below before and after a
   change that adds parallelism. Compare against the baseline: peak RSS within 10%,
   and the process count within the cap in the table above.

### Fixed measurement subsets

| Subset | Command (from the repo root) |
|---|---|
| S1 | `pnpm --filter @repo/payments exec vitest run fake-` |
| S2 | `pnpm --filter hospeda-web exec vitest run test/lib/api` |
| S3 | `pnpm --filter hospeda-api exec vitest run test/middlewares` |

### What never to run locally

- A full package suite: `pnpm --filter hospeda-api test`, `pnpm --filter hospeda-admin test`
  and the like.
- `pnpm test` or `pnpm test:coverage` for the whole repo, and any root command with
  `--concurrency` or `HOSPEDA_TEST_MAX_WORKERS` raised, **while other worktrees run
  dev servers**. Peak processes is the product of both numbers.
- Integration suites in several worktrees at once. They share Postgres, and the
  api integration database name is fixed, so two runs collide.
- `pnpm install` plus tests in a TTY-less shell without `CI=true`: pnpm aborts.

---

## Measured Baseline (apps/api, 2026-06-02)

`apps/api` is the bottleneck package (268 files / 4002 tests).

| Config | Wall-clock | collect (CPU-agg) | tests (CPU-agg) | Result |
|--------|------------|-------------------|-----------------|--------|
| forks, isolate ON (current) | ~421s | 1101s | 69s | 266 passed |
| threads (maxThreads:3) | — | — | — | SIGSEGV crash |
| forks, isolate:false | ~52-69s | ~68-79s | 61-109s | 128/268 files fail |

`collect : tests` ratio ≈ 16:1 — over 90% of cost is per-file cold-import.

See SPEC-188 spec.md §3 for full analysis and the Track B plan.

---

## SPEC-238 — apps/api Sentry mock (2026-06-16)

SPEC-238 extracted the "B2" cold-import lever from SPEC-188. The shared vitest
config (above) already shipped; the remaining win came from mocking Sentry.

`@sentry/node` loads a native `.node` addon and `@sentry/profiling-node` pulls
`nodeProfilingIntegration`; both were paid once per test file during collect.
A global `vi.mock` for both lives in `apps/api/test/setup.ts`. `startSpan`
executes its callback so span-wrapped logic still runs; `isEnabled` returns
`false` to mirror the uninitialized test env. Tests asserting on Sentry calls
override it per-file.

| Metric  | BEFORE (no mock) | AFTER (mock) | Δ      |
|---------|------------------|--------------|--------|
| Wall    | 742.4s           | 607.1s       | −18.2% |
| collect | 1914.6s          | 1526.3s      | −20.3% |

(2 clean consecutive local runs, 385 files / 6648 tests, identical pass/skip
counts. Local proxy — the authoritative number is the self-hosted CI runner.)

### Deferred: the service-core `...actual` lever

The global `vi.mock('@repo/service-core')` still calls `importOriginal()` and
spreads `...actual`, cold-importing the real package per file. Dropping it would
require re-supplying ~58 real value symbols (21 service classes, 32 functions,
4 consts, 1 enum) across ~50 test files via local `importOriginal`, because
`@repo/service-core` exposes no subpath exports (helpers can't be imported
cheaply, and stubbing them would mask real contracts — AC#3). Since the Sentry
mock already beats the ~9% goal 2×, this lever is deferred as not cost-effective
for a P3. Re-open if CI shows the Sentry mock underperforms on the runner.

## Env Knobs Reference

| Var | Default | Where set | Effect |
|-----|---------|-----------|--------|
| `HOSPEDA_TEST_MAX_WORKERS` | unset | shell, or CI step env | Overrides vitest workers per process (integer 1-32). Reaches configs through `turbo.json` `globalPassThroughEnv` |
| `VITEST_MAX_FORKS` | unset | n/a | Deprecated alias of the above. Dropped by turbo strict env mode, so inert under `turbo run` |
| `GITHUB_ACTIONS` | set by GitHub | CI runner | Makes `resolveTestWorkers` use the config's `ci` value instead of the local cap |
| `VITEST_SHARD` | unset | CI step env | vitest shard slice (e.g. `1/5`) |
| `--concurrency` | `4` (`test`), `2` (`test:integration`) | root `package.json` scripts | turbo parallel package limit |

---

## Re-measure Procedure

Never run full package suites locally (rule L-1). Measure with the fixed subsets and
with CI data instead:

```sh
# 1. Local memory and process count on a fixed subset (sequential, one at a time)
bash scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-

# 2. CI timings: per job median / p90 / max over the last green staging pushes
node --import tsx scripts/ci/ci-timings.ts --branch staging --event push --runs 10

# 3. Whole-package numbers (apps/api is the bottleneck): read them from a CI run
#    or from the flake-hunt workflow, not from a local full run
```

---

## Track B — Per-lever Validation Results

> Status: not yet started. Results will be recorded here as Track B tasks complete.

Each lever must pass 3 consecutive fully-green runs before being kept.

| Package | Lever | Run 1 | Run 2 | Run 3 | Verdict |
|---------|-------|-------|-------|-------|---------|
| (pending T-011/T-012/T-013 results) | | | | | |

---

## CI Shard Timing Baseline

> Status: not yet collected (T-002 pending).
> Pre-change shard times will be recorded here for comparison.

| Shard | Pre-change wall-clock | Post-change wall-clock | Delta |
|-------|----------------------|------------------------|-------|
| 1/4 | — | — | — |
| 2/4 | — | — | — |
| 3/4 | — | — | — |
| 4/4 | — | — | — |
