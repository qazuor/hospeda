# Test Performance Guide

> SPEC-188 — Vitest Test-Suite Performance (Track A implemented; Track B not started, see below).
> Local safety rules and the CI epic (HOS-2799) are covered in the first two sections.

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
| vitest workers per process (unit) | `min(local, 3)`, 3 at most | the config's `ci` value, used only when `GITHUB_ACTIONS === 'true'` | `HOSPEDA_TEST_MAX_WORKERS=<1-32>` | `resolveTestWorkers()` in `vitest.shared.config.ts` |
| vitest workers per process (integration) | every integration suite (`hospeda-api`, `@repo/db`, `@repo/seed`, `@repo/service-core`, `@repo/verticals`) uses the helper (`local: 2`) | their `ci` value (3) | `HOSPEDA_TEST_MAX_WORKERS` (`=1` rolls a suite back to serial) | each `vitest*integration*.config.ts` |
| turbo concurrency, `pnpm test` | 4 | `--concurrency=4` in `ci.yml` (unit shards) | `--concurrency` | root `package.json` |
| turbo concurrency, `pnpm test:integration` | 2 | `--concurrency=10` on the integration "packages" leg only. The `service-core` and `hospeda-api` legs filter to one package and pass no flag | `--concurrency` | root `package.json` |
| peak vitest workers, `pnpm test` | 4 x 3 = 12 | n/a | | |
| peak workers, `pnpm test:integration` | at most 2 x 2 = 4 | n/a | | |
| targeted runs | `pnpm test:changed`: one package at a time, `vitest related`. Unit commands get `--maxWorkers=2`, unless `HOSPEDA_TEST_MAX_WORKERS` is set (then the config decides) or `--workers` is passed. Integration commands always get `--maxWorkers=1` | n/a | `--workers` (up to 3), `--integration` | `scripts/test-changed.ts` |

Things that are easy to get wrong:

- **`CI=true` does not select the CI worker count.** Developers prefix `CI=true`
  on local commands because pnpm has no TTY. Only `GITHUB_ACTIONS === 'true'`
  selects the `ci` value, so a local `CI=true` run keeps the cap of 3.
- **Only `HOSPEDA_TEST_MAX_WORKERS` overrides the worker count.** Turbo 2.x strict
  env mode drops any variable that is in no env list, and `turbo.json` lists this
  one in `globalPassThroughEnv`, which passes it to vitest without changing task
  cache hashes. The old `VITEST_MAX_FORKS` alias was inert under turbo and was
  removed in HOS-2810 (T-9.5); setting it now does nothing.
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
  Precedence is `HOSPEDA_TEST_MAX_WORKERS`, then `ci` (GitHub
  Actions only), then `min(local, 3)`.
- **turbo concurrency**: the `--concurrency` flag in the root `test`,
  `test:watch`, `test:coverage` and `test:integration` scripts.
- **CI**: `.github/workflows/ci.yml` passes `--concurrency=4` on the unit test
  calls, `--concurrency=3` on `typecheck` and `--concurrency=10` on the integration
  "packages" leg. The other integration legs pass none. It sets no worker variable.

### Why vitest is pinned

`pnpm-workspace.yaml` overrides `vitest`, `@vitest/coverage-v8` and `@vitest/ui` to
exactly `5.0.5`, so the installed version is a pin and not drift from the `^5.1.0`
ranges. The history shows when it moved (HOS-1893, 4.1.10 to 5.0.5) but records no
reason for pinning exactly. That is tracked in HOS-2896. Do not bump it without
reading that issue.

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
   package owns are listed and not run. `scripts/` runs on `scripts/vitest.config.ts`,
   except `scripts/client-tools` and `scripts/server-tools`: those are bun CLIs with
   their own tests, so they are listed as unowned with a note.
   Integration tests are left out unless you pass `--integration`, and then they run
   with one worker. A failed git command (for example a bad `--base`) exits 2 and
   never reads as "nothing changed".

   Two limits to remember. **Deleting a module leaves its importers untested**,
   because the deleted file is not in the diff. **A change to a root config**
   (`package.json`, the lockfile, `pnpm-workspace.yaml`, `turbo.json`,
   `vitest.shared.config.ts`, `tsconfig*.json`, `biome.json`) can affect every
   package. `test:changed` prints a loud warning for those and does not run them;
   let CI run the full suites.
**A missing database fails the integration suite; it never skips it (HOS-2804).**
The `@repo/service-core` integration setup file calls `requireServiceTestDb()`, which
throws when `HOSPEDA_TEST_DATABASE_URL` is absent, and the global setup fails when
PostgreSQL is unreachable. Start it with `pnpm db:start` first. The old
`isServiceTestDbAvailable()` skip is gone, and `check-no-disabled-tests` rejects any
`skipIf(!isXAvailable())` under an `integration` directory. `vitest list` does not run
setup files, so a list run proves the files collect, not that the database is there.

2. **One file or one directory**, when you know what you touched:

   ```sh
   CI=true pnpm --filter @repo/payments exec vitest run test/fake-clock.test.ts
   CI=true pnpm --filter hospeda-api exec vitest run test/middlewares
   CI=true pnpm exec vitest run --config scripts/vitest.config.ts __tests__/<file>.test.ts
   ```

3. **Measure before you raise anything.** The sampler sums the memory of every
   process in the command's session, because GNU `time -v` reports only the
   largest single process. The sum counts shared pages once per process, so it
   overcounts memory that forked workers share. Treat it as an upper bound that is
   comparable between runs:

   ```sh
   bash scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-
   # stderr: peak_rss_mb=... peak_procs=... wall_s=...
   #         time_max_rss_mb=...   (from /usr/bin/time -v, or "unavailable")
   ```

   It samples every 0.5 s, keeps your command's stdout clean and returns the
   command's own exit code. Use it on the fixed subsets below before and after a
   change that adds parallelism. Compare against the baseline: peak RSS within 10%,
   and the process count within the cap in the table above.

### The `static` vitest project (apps/web and apps/api, HOS-2799 T-7.6)

Tests that read source files and assert a rule run in a `static` project: `node`
environment, no setupFiles, no globalSetup. It is one more project of the same
`test` task, so CI shards it like the others. Its files are listed in
`test/static-test-files.ts` of each app: the patterns `test/static-guards/**/*.test.ts`
and `test/**/*.guard.test.ts`, an explicit extra list, and the files kept in the main
project because they need its setup. `resolveStaticTestFiles` (`vitest.shared.config.ts`)
turns that into one list, which `static` includes and the main project excludes, so a file
runs once. A stale entry throws when the config loads.

- **A new `*.guard.test.ts` lands in `static`.** If it needs the setup (web: jest-dom,
  the lazy i18n catalog; api: the test env variables, the global `@repo/db` mock), it
  fails there. Add it to `STATIC_KEEP_IN_MAIN` with the reason.
- **Run only that project:** `CI=true pnpm --filter hospeda-web exec vitest run --project static`
  (or `hospeda-api`).

### Integration databases (HOS-2799 F5)

Every integration suite (api, db, service-core, seed, verticals) runs on databases
from `@repo/test-db` (`packages/test-db/README.md`):

- **One template per migration hash**, `hospeda_it_tpl_<hash8>`. The first run after a
  migration (or recipe) change builds it (extensions, `drizzle-kit migrate`, extras;
  every step fatal) under a cluster-wide advisory lock and logs `template built`;
  every later run logs `template reused` and its globalSetup takes well under a second.
  `<hash8>` covers every file under `packages/db/src/migrations` (SQL, journal,
  `extras/**`) plus the recipe (`TEMPLATE_RECIPE_VERSION`, the extension list,
  `apply-postgres-extras.mjs`, `drizzle.config.ts`), so a change to any of them builds
  a new template and a branch switch back reuses the old one. In CI each integration leg
  builds it once in a step before vitest (`pnpm --filter @repo/test-db exec tsx src/cli.ts
  ensure-template`, added by #5197), so workers never race the build.
- **One database per vitest worker**, cloned from the template by the first setupFile
  (`@repo/test-db/vitest-worker-setup`): `hospeda_it_<api|db|sc|seed|vert>_<wt6>_<run4>_w<pool>`.
  `<wt6>` is a hash of the worktree root and `<run4>` is random, minted afresh by
  every run's globalSetup as `HOSPEDA_TEST_RUN_ID` (an inherited value is ignored).
  Two worktrees, or two runs in one worktree, never share or drop each other's
  databases, so the old `flock` on a shared lock file is not needed any more.
  A worker runs one file at a time, so no two files ever use one database at the
  same moment: cross-file serialization (advisory locks such as service-core's
  old `sweep-serial-setup.ts`) is not needed, and an advisory lock taken on a
  worker database coordinates nothing outside that worker anyway. Rows an
  earlier file of the same worker committed can still be there.
- **Redis (api only).** Each api worker gets `HOSPEDA_TEST_REDIS_URL` rewritten to
  logical DB = its pool id, replacing any DB index you put in the URL. That isolates
  workers, not worktrees: two worktrees running
  the api suite on one local Redis both use DBs 1..N. So a test never runs `FLUSHDB`
  or wipes keys by pattern: it writes under a run-scoped key prefix (ioredis
  `keyPrefix` with `HOSPEDA_TEST_RUN_ID`, as `mp-cooldown.redis.test.ts` does) and
  deletes only the keys it wrote. The api workers run with
  `--max-old-space-size=4096` (3 x 4 GB fits the 16 GB CI runner).
- **Cleanup.** The teardown drops the run's worker databases; every globalSetup also
  drops other runs' worker databases older than 6 h with no connections (a crashed
  run). Templates are never dropped automatically: `pnpm test:db:prune-templates`
  keeps the 3 newest. Extra databases a test creates itself (seed and db scratch DBs,
  clones) carry the run id too (`runScopedDbName`) and are dropped by their test; the
  teardown also drops, with `WITH (FORCE)`, any of this run's that a crashed test left.
  The name is unique per run, not per worker, so each base belongs to ONE test file
  (a file never runs in two workers at once). Two files that share a base would drop
  each other's database once the suite runs with workers.
- **Prefix.** `HOSPEDA_TEST_DB_PREFIX` replaces `hospeda_it`, and must contain `it` as a
  whole `_`-separated segment (`mine_it`): a prefix such as `hospeda` or `worktree`
  would put dev, template or worktree databases in the namespace this package drops.
- **Deprecated overrides.** `HOSPEDA_TEST_DATABASE_NAME` (api, db),
  `HOSPEDA_SERVICE_TEST_DB_NAME` (service-core) and `HOSPEDA_SEED_INTEGRATION_DB_NAME`
  (seed) still pin the worker database name, but only with one worker (more throws)
  and only inside the `hospeda_it_` namespace. A database already under that name
  without the `@repo/test-db` creation marker is refused, never dropped. Under turbo
  (`pnpm test:integration` from the root, `pnpm --filter <pkg> test:integration`
  through turbo) `HOSPEDA_TEST_DATABASE_NAME` and `HOSPEDA_SERVICE_TEST_DB_NAME` are
  dropped by strict env mode and never reach the suite; they only work with vitest run
  directly (`pnpm --filter <pkg> exec vitest run --config …`). Do not set them: the
  names are already unique per worktree and run.
- **Rolling a suite back to serial.** `HOSPEDA_TEST_MAX_WORKERS=1` runs any
  integration suite with one worker (one worker database) for that run; to make it
  permanent, set the suite config's `local`/`ci` values to 1. The template path stays.
- The cluster is `HOSPEDA_TEST_DATABASE_URL` (any path; the maintenance DB `postgres`
  is used), else the local docker Postgres on 5436. `HOSPEDA_DATABASE_URL` never picks
  the cluster.

### Fixed measurement subsets

| Subset | Command (from the repo root) |
|---|---|
| S1 | `pnpm --filter @repo/payments exec vitest run fake-` |
| S2 | `pnpm --filter hospeda-web exec vitest run test/lib/api` |
| S3 | `pnpm --filter hospeda-api exec vitest run test/middlewares` |
| S4 (integration, from F5 on) | `pnpm --filter @repo/verticals test:integration` |

### What never to run locally

- A full package suite: `pnpm --filter hospeda-api test`, `pnpm --filter hospeda-admin test`
  and the like.
- `pnpm test` or `pnpm test:coverage` for the whole repo, and any root command with
  `--concurrency` or `HOSPEDA_TEST_MAX_WORKERS` raised, **while other worktrees run
  dev servers**. Peak processes is the product of both numbers.
- Several integration suites at once across worktrees **for load reasons only**.
  They no longer collide (see "Integration databases" above), so no `flock` is
  needed, but each run still costs CPU and memory on the shared machine.
- `pnpm install` plus tests in a TTY-less shell without `CI=true`: pnpm aborts.
- A loop that runs a test file over and over to catch a flake. Repetition runs on CI,
  through the flake-hunt workflow (next section).

---

## Flaky tests

A flaky test fails and passes on the same code. HOS-2799 phase 2 (HOS-2803) measured
15 of 150 CI runs needing a rerun, most of them for this reason. The rule below keeps
new flakes visible and short-lived.

### The flake rule

1. **A CI job failed and then passed on rerun with the same SHA? That is a flake, and
   whoever reran it reports it.** Open one issue in Linear team `Hospeda`, or update the
   existing one, titled `Flaky: <file> > <test>`. Link both runs: the red one and the
   green rerun. Use the labels in the CLAUDE.md labeling table (`area-*`, `source-*`).
   There is no `flaky` label, so do not invent one. If the owner wants one, it is
   created after approval.
2. **Fix it within the next working week.** There is no quarantine mechanism. Hard-coded
   `.skip` and `.only` are forbidden and guarded, in `.tsx` files too.
   Use `it.skipIf(condition)` only for a genuine condition, never to hide a flake.
3. **Never add `retry` to a vitest config.** A retry turns a flake green on its second
   try, so nobody sees it. `pnpm check:vitest-worker-cap` (predicate c) fails any
   `retry` key in a `vitest*.config*` file under `apps/`, `packages/`, `scripts/` or
   `infra/`, and in the root `vitest.config.ts` and `vitest.shared.config.ts`. There
   are no exceptions: HOS-2803 T-2.8 removed the last one, service-core's `retry: 1`,
   after a `retry=0` flake-hunt found nothing it was hiding, and emptied the
   allowlist. Retries for integration and Playwright e2e are decided separately
   (HOS-2799 OQ-7).

To fix a flake: reproduce it on flake-hunt with at least 20 attempts, find the root
cause, fix it, and show **0 failures in 50 attempts** on flake-hunt. Post that run's
link on the issue. Reproduce it on **its CI shard** (next section): a flake that only
fails in CI rarely fails alone.

### The flake-hunt workflow

`.github/workflows/flake-hunt.yml` runs one package's test task, or a filtered part of
it, N times in parallel on CI runners. It then reports, per test, how many attempts
passed and failed. This is the **only** sanctioned way to repeat a suite (rule L-1).

| Field | Meaning | Default |
|---|---|---|
| `package` | Workspace package name: `hospeda-api`, `hospeda-web`, `admin`, `@repo/service-core`, ... | required |
| `task` | The turbo task: `test`, or `test:integration` (needs `with_postgres`) | `test` |
| `files` | Space-separated vitest file filters (`AiChatWidget test/utils/foo.test.ts`) | the whole suite |
| `repeat` | Attempts, 1-50 | 20 |
| `retry` | `vitest --retry` per attempt. Keep 0 to see every flake | 0 |
| `shuffle` | `--sequence.shuffle` with a per-attempt seed, printed in the log | false |
| `with_postgres` | Start the Postgres and Redis services of CI's integration job | false |
| `shard` | Reproduce one CI shard, `N/M` (`2/8`, `3/4`), exported as `VITEST_SHARD` like `ci.yml`. Not together with `files` | none (the whole suite) |

Each run has these jobs:

1. **validate** rejects a bad request: a package that is not a workspace, a task other
   than `test` / `test:integration`, a task whose script does not expand `$VITEST_ARGS`,
   `test:integration` without Postgres, a filter that starts with `-`, a `repeat`
   outside 1..50, a `retry` that is not a non-negative integer, a `shard` that is not
   `N/M` with `1 <= N <= M <= 50`, a `shard` together with `files`, or a `shard` for a
   script or turbo task that does not consume `VITEST_SHARD`.
2. **build** builds the package and its workspace dependencies once.
3. **attempt** (or **attempt-postgres**) runs one job per attempt, with `fail-fast: false`.
   Each attempt runs the task **the way CI does**, `turbo run <task>`. Turbo's strict
   env mode therefore gives the suite the same environment as in CI. The vitest flags
   travel in `VITEST_ARGS`. `--only --force` runs the task alone and never reads the
   turbo cache, so every attempt really executes the tests. The attempt records the
   task's cache status from `turbo run --summarize`, and an attempt that is not a
   `MISS` fails the run. Workers come from each config's `ci` value, as in `ci.yml`. At
   most 10 attempts run at once, which leaves runners free for PR CI. Each attempt has
   the same 30-minute timeout as one CI test leg: an attempt that needs more is larger
   than any job CI runs, so hunt a shard instead.
4. **aggregate** merges the attempts into a per-test table in the run's summary and
   uploads it as the `flake-report` artifact (`flake-report.json`).

The run is red when:

- any test failed in at least one attempt, or passed only on a retry;
- a file failed to load, or an attempt crashed, reported nothing, or cannot prove its
  tests ran (turbo replayed them, or left no run summary);
- **zero tests ran**. A run with no tests is a failure, never a pass, so a mistyped
  filter does not read as "no flakes".

Each attempt uploads only file names, test names and outcomes. The raw vitest JSON can
echo env values through failure messages, and the repository is public. The failure
messages are in each attempt's job log. To replay a shuffled order locally, take the
`Shuffle seed for attempt N` line and run that one file with
`--sequence.shuffle --sequence.seed=<seed>`.

### Reproducing a CI flake: hunt its shard

Most flakes do not fail in isolation. Measured on HOS-2803: purge-on-request alone,
ListingMapFavoriteButton alone, and the whole api `listing-publication` integration
directory each passed 20 of 20 attempts, while the same tests kept failing in CI. They
fail under the load and the neighbours of a real CI shard. And a whole large package is
no substitute: a whole-package `hospeda-web` hunt had 7 of 10 attempts cut at the
timeout, because CI never runs that much in one job.

So the recommended reproduction is a hunt on **the CI shard the test failed in**:

- `shard=<N/M>` of the failing job, no `files` filter;
- **no** `shuffle`: CI runs files in a fixed order, and the hunt should too;
- `repeat` 20 to 50.

Find the shard from the name of the failing CI job:

| Failing CI job | Hunt with |
|---|---|
| `Unit Tests (shard 2/8)` | `package=<the package whose test failed> shard=2/8` |
| `Integration Tests (api 3/6)` | `package=hospeda-api task=test:integration with_postgres=true shard=3/6` |
| `Integration Tests (service-core 1/3)` | `package=@repo/service-core task=test:integration with_postgres=true shard=1/3` |
| `Integration Tests (packages)` | `package=<the package> task=test:integration with_postgres=true` (that leg is not sharded) |

In a unit shard, the log prefixes each line with the package (`hospeda-web:test: ...`),
which tells you the package.

How close this is to CI:

- **Integration legs: exact.** CI runs one package per leg with `VITEST_SHARD`, and so
  does the hunt.
- **Unit shards: the package's slice, not the whole job.** CI runs
  `turbo run test --concurrency=4` over every package with the same `VITEST_SHARD`,
  so the slice of `hospeda-web` shares the runner with three other packages' slices.
  The hunt runs the same files, in the same order, with the same workers, but without
  that CPU contention. If a unit flake still does not reproduce on its shard, that
  contention is the remaining difference.

`shard` and `files` cannot be combined: vitest applies the shard AFTER the filter, so
the attempt would run a slice of the filtered files, which is no CI shard. A shard that
holds no test file fails the run as "0 tests", like a filter that matches nothing.

Once the flake reproduces, `shuffle=true` (on the shard or on the suspect files) tells
order from timing: it surfaces tests that depend on what ran before them, which CI's
fixed order hides. Replay a failing order with the seed printed in the attempt log.

```sh
# Web unit shard 2/8, 30 attempts, CI order
scripts/ci/start-flake-hunt.sh origin/staging package=hospeda-web shard=2/8 repeat=30

# API integration leg 3/6, 30 attempts
scripts/ci/start-flake-hunt.sh origin/staging package=hospeda-api task=test:integration \
  with_postgres=true shard=3/6 repeat=30

# Once on main, the same as a dispatch
gh workflow run flake-hunt.yml -f package=hospeda-web -f shard=2/5 -f repeat=30
```

### Starting a hunt on any ref (push trigger)

**Until `flake-hunt.yml` is on `main`, `workflow_dispatch` does not exist for it, so
use the push trigger.** It also works afterwards, and on any ref.

A push to a branch named `flake-hunt/**` starts the workflow. The request is the file
`.github/flake-hunt.request.json` on that branch, with the same fields as the table
above (numbers and booleans may be JSON numbers and booleans):

```json
{ "package": "hospeda-web", "files": "AiChatWidget", "repeat": 50, "shuffle": true }
```

`scripts/ci/start-flake-hunt.sh` does it for you. It takes the ref to hunt on and the
fields as `key=value`. It commits the request file on top of that ref in a temporary
worktree and pushes `flake-hunt/<package>-<timestamp>`. Your working tree, index, HEAD
and local branches are never touched:

```sh
# Preview the branch and the request; creates and pushes nothing
scripts/ci/start-flake-hunt.sh --dry-run origin/staging package=@repo/test-clock repeat=3

# On staging
scripts/ci/start-flake-hunt.sh origin/staging package=hospeda-web files=AiChatWidget repeat=50 shuffle=true

# On a pull request's code (its head ref is fetched from origin)
scripts/ci/start-flake-hunt.sh refs/pull/1234/head package=hospeda-web \
  "files=ListingViewsWidget AnalyticsSection" repeat=50

# On any branch or SHA
scripts/ci/start-flake-hunt.sh origin/spec/HOS-2803-f2-flake-hunt package=@repo/service-core retry=0 repeat=10
```

Things to know:

- **The ref must already contain `flake-hunt.yml`.** If it does not, the script stops
  and tells you so. Merge `staging` into that branch first.
- **`origin/<branch>` and `refs/pull/...` are fetched before every hunt,** so a stale
  local copy is never hunted. The script prints the commit it resolved (SHA, date,
  subject) before it pushes.
- **A local-only base is pushed with its whole history.** Hunting on a local SHA or an
  unpushed branch publishes those commits to the remote under `flake-hunt/**`. Do not
  hunt on work you do not want public; the repo is public.
- **One push, one hunt.** A new push to the same `flake-hunt/**` branch cancels the hunt
  in flight (per-branch concurrency).
- **Delete the branch when you are done:** `git push origin --delete flake-hunt/<...>`.
- **Keep `HOS-<n>` out of the branch name.** Linear links a branch that names an issue
  and can move that issue's state. The script's default name uses the package only.
- **The request file never reaches `staging` or `main`.** `pnpm check:no-flake-hunt-request`
  (its own Guards step in CI) fails a PR that carries it. Do not open a PR from a
  `flake-hunt/**` branch.
- **A push to `flake-hunt/**` starts no other workflow.** Every other push-triggered
  workflow filters on `main`, `staging` or `epic/**`. The ones triggered by
  `pull_request` need a PR.

### Dispatching it (once the workflow is on `main`)

GitHub accepts a `workflow_dispatch` only for a workflow that exists on the default
branch (`main`). After that, `--ref <branch>` runs the workflow and the tests as they
are on that branch. Watch the run with `gh run watch`, then download the report:
`gh run download <run-id> -n flake-report`.

```sh
# An integration test against Postgres, 50 attempts (purge-on-request, T-2.1)
gh workflow run flake-hunt.yml -f package=hospeda-api \
  -f task=test:integration -f files=purge-on-request-route \
  -f repeat=50 -f with_postgres=true

# Two web component files after removing real waits (T-2.3)
gh workflow run flake-hunt.yml -f package=hospeda-web \
  -f "files=ListingViewsWidget AnalyticsSection" -f repeat=50

# Shared state or timing? Shuffle the order (AiChatWidget, T-2.4)
gh workflow run flake-hunt.yml -f package=hospeda-web \
  -f files=AiChatWidget -f repeat=50 -f shuffle=true

# A whole large package with no retry, split in halves (how T-2.8 cleared
# service-core before dropping its retry: 1; run shard=2/2 the same way)
gh workflow run flake-hunt.yml -f package=@repo/service-core -f retry=0 -f repeat=10 -f shard=1/2

# Proving the workflow itself on one small package (AC-F2-1)
gh workflow run flake-hunt.yml -f package=@repo/test-clock -f repeat=3
```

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
| `GITHUB_ACTIONS` | set by GitHub | CI runner | Makes `resolveTestWorkers` use the config's `ci` value instead of the local cap |
| `VITEST_SHARD` | unset | CI step env (`<n>/<total>`) | The shard. Every package `test`/`test:coverage` script and the sharded integration scripts expand it with `${VITEST_SHARD:+--shard=$VITEST_SHARD}`; unset adds nothing. It is in the `env` of the test tasks in `turbo.json`, so it is part of their hash (shards do not share a cached result) and of nothing upstream. CI never passes `--shard` after `--`: turbo hashes passthrough args into every task, `build` included (HOS-2802) |
| `VITEST_ARGS` | unset | CI step env | Extra vitest flags (reporters, `--outputFile.json=...`, coverage thresholds), expanded unquoted as `$VITEST_ARGS` by the same scripts, so a value must not contain a space. Also in the `env` of the test tasks. Use it instead of `turbo run test -- <flags>`, which would change every `build` hash. `scripts/check-vitest-shard-env.ts` enforces both variables |
| `--concurrency` | `4` (`test`), `2` (`test:integration`) | root `package.json` scripts | turbo parallel package limit |
| `HOSPEDA_TEST_DB_PREFIX` | `hospeda_it` | shell | Namespace of every integration database `@repo/test-db` creates and drops. Reaches the suites through `turbo.json` `globalPassThroughEnv` (not hashed) |
| `HOSPEDA_TEST_RUN_ID` | minted per run | the integration globalSetup | `<wt6>_<run4>` that scopes this run's worker and scratch databases. Never set it: the globalSetup overwrites it. It is in no turbo hash |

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

> Status: not started. Nothing below has been measured. Results will be recorded
> here as Track B tasks complete.

Each lever must pass 3 consecutive fully-green runs before being kept.

| Package | Lever | Run 1 | Run 2 | Run 3 | Verdict |
|---------|-------|-------|-------|-------|---------|
| (pending T-011/T-012/T-013 results) | | | | | |

---

## CI Timing Baseline (2026-12-07)

Measured with `pnpm exec tsx scripts/ci/ci-timings.ts` (HOS-2801, F0). Medians over
10 runs, so single runs and CI noise do not decide anything.

Over 10 green `staging` pushes:

| Job group | Median | p90 | Note |
|---|---|---|---|
| Unit shards (5, before HOS-2810) | 1.1 to 1.3 min | 5.0 to 7.9 min | cache misses reach 25 min |
| API integration legs (4) | 21.5 to 24.1 min | | |
| Run wall time | 46.6 min | | |
| Runner minutes per run | 144.6 | | |

Over 10 PR runs:

| Job group | Median |
|---|---|
| Unit shards (5, before HOS-2810) | 7.0 to 12.1 min |

The unit matrix has 8 shards (`shard: [1, 2, 3, 4, 5, 6, 7, 8]` in `ci.yml`; it had 5 until HOS-2810, owner decision 2026-12-15, target of 15 min or less per shard, fall back to 7 if queue waits get frequent). The 5-shard measurements above predate the change. The old table
that listed shards 1/4 to 4/4 predates that and was never filled.

The integration matrix has 6 api legs and 3 service-core legs, plus the unsharded
`packages` leg. Until HOS-2885 (owner decision 2026-12-19) there were 4 api legs and 2
service-core legs. With the duration-weighed split, the slowest api leg still took a
median of 9.7 min, against 8 min for G-5 and OQ-4. The per-leg numbers are on HOS-2885.
