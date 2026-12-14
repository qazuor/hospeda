# F1. CI quick wins

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F1>`.
Hard dependency: F0 (T-0.1 reports, T-0.2 timing tool).

## Goal

Take the largest wall-time and runner-minute wins that need **no test changes**:

- disposable Postgres without durability;
- one build cache key shared by all shards;
- correct turbo inputs;
- a cached `test:integration`;
- Guards split into two parallel jobs;
- a measured decision on the fixed per-job overhead.

## Rationale (evidence; numbers measured in report 01 unless marked E)

1. **TRUNCATE between tests is expensive.**
   - `testDb.clean()` costs about 1.1-1.2 s per test, on Postgres with default
     `fsync`.
   - 765 API tests in the 800-1500 ms band sum to 867 s per run, about 216 s per
     shard. Report 02 R3 estimates (E) 1-3 min saved per leg across 7 legs.
2. **Every job that passes `-- --shard=N/M` gets its own build hash.**
   - On a miss, each unit shard rebuilds for 4-9 min. Each integration job spends
     101-231 s rebuilding instead of 2-13 s.
   - That explains 14 of the 25 timeout cuts.
   - The comment at `ci.yml:920-926` ("the build warm-up stays warm") is false for shards.
3. **`test:integration` has `cache: false`** (`turbo.json:75-83`).
   - 3 push runs had a 100% unit hit rate and still spent 25-27 min on integration.
   - Pushes to `staging` (42 of 150 runs) re-run exactly what the PR run already
     proved on the same merge result.
4. **turbo `test` inputs are a narrow allowlist** (`turbo.json:63`).
   - It leaves out the configs, `package.json`, `.json` and `.css`.
   - Correctness rests on the same-package `build` hash.
   - Files read from outside the package are not hashed at all.
5. **Guards is 485 s and 122 serial steps.**
   - `test:scripts` takes 98 s, `business-line-decisions` 74 s,
     `bare-cloudinary-img` 38 s and `venue-retired-word` 18 s. Together that is 47%.
   - It is off the critical path but it is the slowest feedback for guard-only failures.
6. **Each job carries 110-130 s of fixed cost.**
   - Setup takes 33-37 s, including a 546 MB store restore and `pnpm install`.
   - Post steps take 9-14 s, attributed to `pnpm store prune` by pnpm/action-setup.
     This attribution still needs verifying.

## Scope: files to touch

- `.github/workflows/ci.yml`:
  - the integration Postgres step;
  - the unit and integration run steps;
  - the Guards job split;
  - `ci-pass` needs;
  - the stale comment at lines 920-926.
- `turbo.json`: `test` and `test:integration` inputs, cache.
- `.github/actions/setup/action.yml`, only if T-1.6 decides so.
- `scripts/check-turbo-test-inputs.ts` (new) plus its test (T-1.4).

## Design

### T-1.1 Postgres durability off

Extend the step at `ci.yml:1069-1077`:

```bash
docker exec "$PG" psql -U hospeda_user -d postgres -c "ALTER SYSTEM SET max_locks_per_transaction = 1024"
docker exec "$PG" psql -U hospeda_user -d postgres -c "ALTER SYSTEM SET fsync = off"
docker exec "$PG" psql -U hospeda_user -d postgres -c "ALTER SYSTEM SET synchronous_commit = off"
docker exec "$PG" psql -U hospeda_user -d postgres -c "ALTER SYSTEM SET full_page_writes = off"
docker restart "$PG"   # existing restart + readiness loop
# extend the existing SHOW assertion to all four settings
```

- **Why it is safe.** The container is disposable and dies with the job. A crash loses
  nothing that matters.
- **Rename the step** to "Tune the integration Postgres (locks, no durability)".

### T-1.2 One build hash for every shard

1. **Diagnosis (done, no execution).** See "Implementation notes" below: turbo hashes
   `--` passthrough args into every task of the run, `build` included, so a sharded
   run never matched the hash the Build job stored.
2. **Fix: the shard and every vitest flag travel in env vars, not in args.**
   - Every `test`, `test:coverage` and `test:integration*` vitest script expands
     `${VITEST_SHARD:+--shard=$VITEST_SHARD} $VITEST_ARGS` (the unsharded integration
     scripts of db, seed and verticals only `$VITEST_ARGS`). pnpm runs scripts with
     `sh`; an unset or empty variable adds nothing. `$VITEST_ARGS` is unquoted on
     purpose so sh splits it into flags, which means no flag value may contain a space
     (none does today: reporters, `--outputFile.json=...`, `--coverage.thresholds.*=0`).
   - `turbo.json` lists `VITEST_SHARD` and `VITEST_ARGS` in the `env` of `test`,
     `test:coverage`, `test:integration` and `test:integration:coverage`. They are part
     of those tasks' hash and of nothing upstream, and strict env mode no longer
     strips them.
   - `ci.yml` has no ` -- ` on any `turbo run test*` command. Each step sets
     `VITEST_SHARD` from the matrix (sharded steps) and `VITEST_ARGS` (reporters,
     output file, coverage thresholds) in its `env`. The build `dependsOn` chain is
     untouched, so the test task's builds get the Build job's hash and restore from the
     `build-outputs` artifact.
   - Any other step-level value that is turbo `globalEnv` is hashed into every `#build`
     too. The API leg's three app URLs used to be pinned on its step, so they now live
     in the `env` option of the vitest `test` block in
     `apps/api/vitest.config.integration.ts`, which applies inside the workers.
3. **Why not `--only` (rejected).** With `--only`, `@repo/service-core#test` has
   `dependencies: []` and a different hash: the test hash stops including its
   upstream build hashes. The repo uses the turbo remote cache, so a PR that breaks
   `packages/schemas/src` and `service-core` tests could take a remote HIT from an
   earlier green run (false green), and `test:coverage` could replay a stale
   `coverage/**`.
4. **Visibility.** Each sharded turbo test step runs under `shell: bash` (pipefail)
   and tees the turbo log; a following step runs `scripts/ci/warn-turbo-build-miss.sh`,
   which emits a `::warning::` when any `<pkg>:build: cache miss` line appears. It is
   never a gate.
5. **Guard.** `scripts/check-vitest-shard-env.ts` (own Guards step, in `check:guards`)
   fails when a vitest test script lacks either expansion, when a `turbo run test*`
   command in `ci.yml` contains ` -- `, or when `turbo.json` loses `VITEST_SHARD` or
   `VITEST_ARGS` on a test task.
6. **Resolved: other passthrough flags.** The reporter flags and the coverage
   thresholds were also `--` passthrough (a `--dry=json` run with only
   `-- --reporter=default --reporter=json` changed `@repo/schemas#build` to
   `1aef516...` against `5fe65ca...`). They now travel in `VITEST_ARGS`, so nothing
   reaches turbo after `--`.

### T-1.3 Cache `test:integration`

1. **Audit what the integration suites read outside their package.**
   - Search: `rg -n "readFileSync|readdirSync|resolve\(__dirname, '\.\./\.\./\.\." apps/api/test/integration packages/{db,seed,verticals,service-core}/test`.
   - Every path outside the package that is not already covered by a dependency's
     `build` hash goes into `inputs`.
   - Examples to check: `scripts/`, `docs/`, `.github/`, `packages/db/src/migrations/**`.
     The db `build` inputs are `$TURBO_DEFAULT$`, so migrations are already in
     `@repo/db#build`'s hash for packages that depend on `@repo/db`.
2. **Change `turbo.json`:** `"test:integration": { "dependsOn": ["^build"], "cache": true, "outputs": [], "inputs": ["$TURBO_DEFAULT$", <audited externals>], "env": [...] }`.
   Apply the same to `test:integration:coverage`, except that it keeps
   `outputs: ["coverage/**"]`.
3. **Safety valves.**
   - Pushes to `main` and every `workflow_dispatch` bypass the cache through a per-run
     nonce, not `--force` (owner decision, 2026-12-07: `--force` is run-wide and would
     re-execute every `#build` too). `TURBO_INTEGRATION_NONCE` is in the `env` of the
     integration tasks only; the job sets it to `<run_id>-<run_attempt>` on those runs
     and to the empty string on every other run.
   - A failed run is never cached, so a flaky failure is not "remembered".
4. **The cutover-db step** (`ci.yml:1154-1156`) does not go through turbo and is
   unaffected; F3 T-3.8 deletes it (OQ-1).

### T-1.4 Correct the unit `test` inputs

- **Change** `"inputs"` to `["$TURBO_DEFAULT$", <audited externals>]`. The `!**/*.md` and
  `!docs/**` excludes this design first listed were dropped: they are inert while `test`
  depends on the package's own `build`, whose hash includes the markdown.
- **Audit external reads in unit tests.** Web tests read `docs/analytics/*.md`
  (`apps/web/test/docs/session-replay-privacy-doc.test.ts`). Scripts and seed read
  repo files. Use the same `rg` as T-1.3 over `apps/*/test`, `apps/*/src/**/*.test.*`
  and `packages/*/test`.
- **Guard.** `scripts/check-turbo-test-inputs.ts` holds a frozen list of test files
  allowed to read outside their package, each mapped to a declared input. It fails on
  a new external read that is not declared.
  - It is an AST-free regex scan for `readFileSync|readdirSync|globSync` with `../..`.
  - The header lists its blind spots: dynamic paths and helpers.
  - It is its own Guards step and is in `check:guards`.
- **Measure the hit rate before and after** (ci-timings plus the turbo summary). Expect
  a lower hit rate and no stale hits. Measured (dry-run hashes, 35 `test` tasks): a
  web-only change now invalidates 11 of them, where before it invalidated 1, and a change
  to `scripts/production-catalog/catalog.ts` invalidates 12, where before it invalidated 0
  although 12 packages read it. The owner accepts that cost; F2/F8 recover the hit rate by
  moving the repo-wide scans to the Guards job.

### T-1.5 Timeouts and failure classification

- **Keep `timeout-minutes: 30`.** T-1.2 should remove the timeout cuts. If unit or
  integration jobs still exceed 20 min after T-1.2, record the files from T-0.1 and
  hand them to F2 or F8. Do not raise the cap (`ci.yml:1027-1028` already says so).
- **Two minor items:**
  - `apps/api/vitest.config.integration.ts:86`: lower `--max-old-space-size=8192` →
    `4096` once F5 runs 3 workers, not here. Record that here as a note.
  - Typecheck OOM: already mitigated with `--concurrency=3` (#4955). Track it only
    through ci-timings.

### T-1.6 Fixed per-job overhead

- **Measure** from `gh run view --json jobs` step timings over 10 runs: "Setup pnpm",
  "Setup pnpm cache", "Install dependencies", "Post Setup pnpm" and "Post Setup pnpm cache".
- **Decision rule:**
  - If the post-step prune is ≥ 5 s median, set `pnpm/action-setup` so it does not
    prune: pin the version, use the documented input, or move the store cache to
    `actions/setup-node` with `cache: pnpm`.
  - If install is ≥ 25 s, evaluate restoring `node_modules` keyed on the lockfile
    hash, for jobs that do not build.
  - Adopt a change only if it saves ≥ 10 s per job across ≥ 5 runs.
- **Use `context7` for the current `pnpm/action-setup` inputs before editing.** This is
  repo policy for library facts.

### T-1.7 Split Guards into two parallel jobs

- **Ordering principle.** Order is by measured step duration (T-0.1 summary plus
  `gh run view` step times), so each job lands at ≤ 300 s (G-12).
  - `guards-static`: all `check:*` and `bash scripts/check-*` steps (~385 s → split as needed).
  - `guards-tests`: the i18n/env/schema-drift steps, `test:scripts` and the bun suites.
  - Steps that need `CI_BASELINE_SHA` stay together with the "Resolve diff baseline"
    step. Both jobs run it, because it is cheap.
- **`ci-pass` needs both jobs**, and each must be `success`.
- **Keep the job name prefix "Guards"** so `hops ci` output stays readable.

## Acceptance criteria

- **AC-F1-1.** The integration Postgres reports `fsync=off`, `synchronous_commit=off`,
  `full_page_writes=off` and `max_locks_per_transaction=1024`; the step asserts all four.
  The median API integration leg duration over 5 runs is lower than the F0 baseline.
  Record the delta.
- **AC-F1-2.** On a PR that changes `packages/schemas/src` (a full unit miss), no unit
  shard and no integration leg executes a `build` task. Every `#build` line in the turbo
  output says `cache hit`. The slowest unit shard is ≤ 15 min.
- **AC-F1-3.** A `staging` push whose tree equals an already-green PR merge-ref shows
  `cache hit` for every `test:integration` task, and every integration leg finishes in
  ≤ 4 min.
- **AC-F1-4.** A push to `main`, or a dispatch, runs integration without replaying the
  cache. Verification: every `test:integration*` task shows `cache miss` in the turbo log,
  because a per-run nonce (`TURBO_INTEGRATION_NONCE`) is part of its hash, while every
  `#build` task still shows `cache hit`.
- **AC-F1-5.** A deliberate change to an audited external input (e.g., one migration
  file in a scratch PR) invalidates `test:integration` for api, db, seed, verticals and
  service-core. The PR is a mutation check and is closed unmerged.
- **AC-F1-6.** `check-turbo-test-inputs` is green, runs in CI, and fails on a new
  undeclared external `readFileSync` (mutation).
- **AC-F1-7.** Two Guards jobs, each with a median ≤ 300 s over 5 runs, and `ci-pass`
  requires both.
- **AC-F1-8.** A written decision on per-job overhead with measured numbers, posted on
  `HOS-<F1>`. Any adopted change saves ≥ 10 s per job.
- **AC-F1-9.** Zero timeout cuts across the 5 measured runs. Over the following 2 weeks,
  `ci-timings` reports cuts ≤ 1, and any cut is attributed to a file.

## Risks and mitigations

- **R-F1-1. A cached integration result hides a change in an unhashed input.**
  - Mitigation: the audit, the per-run nonce on `main` and dispatch and the mutation check AC-F1-5; the
    guard in T-1.4 prevents new undeclared reads in unit tests.
  - For integration tests, the T-1.3 audit list lives in the phase doc, and F7 extends
    the guard to integration dirs.
- **R-F1-2. A sharded test step rebuilds the monorepo or hides a stale build.**
  - `--only` was rejected for this (it drops upstream hashes from the test hash and
    risks a false green through the remote cache). The env approach keeps the full
    `dependsOn` chain, so there is no stale-dist risk.
  - Mitigation: `check-vitest-shard-env` guard, and the build-miss warning step.
  - Residual: reporter and coverage-threshold flags are still passthrough (T-1.2 item 6).
- **R-F1-3. Durability off changes behaviour that tests rely on.**
  - Mitigation: none expected, because durability does not change semantics within a
    live server. Revert is one line.

## Rollback

Revert the individual PR:

- T-1.1 is one CI step;
- T-1.2 means reverting the `VITEST_SHARD` expansion in the package scripts, the `turbo.json` env entries, the `ci.yml` steps and the guard;
- T-1.3 is `cache: false`;
- T-1.7 is merging the jobs back.

## Local-resource impact

None: these changes are CI-only. T-1.4 changes local turbo cache keys, which causes
one local miss.

## Staging-mergeability

Each task is its own PR, green on its own. None depends on F2 or later.

## PR plan

1. `[HOS-<F1>] ci(integration): run the disposable Postgres without durability` (T-1.1)
2. `[HOS-<F1>] ci(test): share one build hash across shards through VITEST_SHARD` (T-1.2, T-1.5 note)
3. `[HOS-<F1>] ci(turbo): hash every test input and guard external reads` (T-1.4)
4. `[HOS-<F1>] ci(turbo): cache test:integration with audited inputs` (T-1.3)
5. `[HOS-<F1>] ci(guards): split the Guards job in two parallel jobs` (T-1.7)
6. `[HOS-<F1>] ci(setup): cut fixed per-job overhead` (T-1.6). Only if adopted; otherwise
   a comment on the issue. The last PR carries `Closes HOS-<F1>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-1.1 | Postgres durability off in integration legs | S | T-0.1 |
| T-1.2 | Diagnose and fix the build hash per shard (`VITEST_SHARD` env) | M | T-0.1 |
| T-1.3 | Cache `test:integration` with audited inputs + per-run nonce on main/dispatch | M | T-1.2, T-1.4 |
| T-1.4 | Correct unit `test` inputs + `check-turbo-test-inputs` guard | M | — |
| T-1.5 | Timeout policy and hand-off of slow files | S | T-1.2 |
| T-1.6 | Measure and decide on fixed per-job overhead | S | T-0.2 |
| T-1.7 | Split Guards into two jobs | M | T-0.1 |

### T-1.1

- **Files:** `.github/workflows/ci.yml` (step at 1069-1077).
- **Definition of done:** AC-F1-1.
- **Verification:** the CI log of the step; `ci-timings --jobs 'Integration'` before and after.

### T-1.2

- **Files:** `.github/workflows/ci.yml`, `turbo.json`, the vitest `package.json` scripts
  of `apps/*` and `packages/*`, `scripts/ci/warn-turbo-build-miss.sh`,
  `scripts/check-vitest-shard-env.ts` and its test.
- **Definition of done:** AC-F1-2, with the dry-run diagnosis posted on the issue.
- **Verification:**
  - the dry-run commands in Design (no execution);
  - one scratch PR touching `packages/schemas/src`.

### T-1.3

- **Files:** `turbo.json`, `.github/workflows/ci.yml`. The audit list goes into this
  doc under "Measurements".
- **Definition of done:** AC-F1-3, AC-F1-4, AC-F1-5.
- **Verification:** `pnpm turbo run test:integration --dry=json | jq '.tasks[] | {taskId, inputs: (.inputs|length)}'`.

### T-1.4

- **Files:** `turbo.json`, `scripts/check-turbo-test-inputs.ts`,
  `scripts/__tests__/check-turbo-test-inputs.test.ts`, `package.json`, `.github/workflows/ci.yml`.
- **Definition of done:** AC-F1-6. The hit rate is measured.
- **Verification:**
  - `pnpm check:turbo-test-inputs`
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-turbo-test-inputs.test.ts`

### T-1.5

- **Files:** none, or `ci.yml` comments.
- **Definition of done:** AC-F1-9. Slow files are listed and handed to F2/F8.
- **Verification:** `ci-timings` cut count.

### T-1.6

- **Files:** possibly `.github/actions/setup/action.yml`.
- **Definition of done:** AC-F1-8.
- **Verification:** `ci-timings` with step timings.

### T-1.7

- **Files:** `.github/workflows/ci.yml`.
- **Definition of done:** AC-F1-7.
- **Verification:** `ci-timings --jobs Guards`.

## Measurements

| Metric | Before (F0) | After |
|---|---|---|
| API integration leg medians | 1313 / 1355 / 1338 / 1384 s for api 1/4 to 4/4 (28 green `staging` push and dispatch runs, 2026-12-03 to 2026-12-07 20:18 UTC; pooled 1328 s; 112 legs) | 1436 / 1112 / 1441 / 1216 s (7 green runs between #5003 and #5006, 2026-12-07 20:18 to 2026-12-08 01:43 UTC, runs 47910992354 to 47960284782; pooled 1224 s, -104 s, -8%). Inside the noise, see "F1 after-measurements (2026-12-14)" |
| Packages / service-core leg medians | packages 823 s; service-core 596 / 504 s (same 28 runs) | packages 961 s; service-core 501 / 510 s (same 7 runs as above). No consistent change |
| Unit shard on full miss (slowest) | 395-1437 s per shard on a miss (`spec.md` 5.1); slowest single shard seen 2026-12-03 to 2026-12-07: 1504-1785 s | Every `#build` is a `cache hit` on a miss (28 of 28 builds, 5 shard logs of 3 runs). The slowest shard of those runs is still 1327 s, 1363 s and 1466 s (22-24 min). Across the 166 green runs from 2026-12-12, the slowest shard has median 1353 s, p90 1548 s |
| Integration legs on push with identical tree | 1250-1550 s (the legs ran in full) | 75-109 s per leg on the 5 identical-tree `staging` pushes 49204867185, 49196801591, 49184922841, 49180454611, 49177839431; every `test:integration` task is a `cache hit` in the 6 logs read |
| Guards wall | 517 s, one job (median of 6 green `staging` runs, 2026-12-07 16:09 to 2026-12-08 02:05 UTC) | Real: `Guards (1/2)` 317 s and `Guards (2/2)` 209 s (medians of the last 5 green `staging` pushes: 49204867185, 49196801591, 49190682565, 49187658483, 49184922841). Over the last 10: 316 s and 212 s. The simulation said 292 s and 290 s |
| Setup / post step medians | Setup composite 39 s, its post 10 s (114 jobs, 6 runs); cache post 10.6 s | Setup composite 33 s and its post 0 s (100 jobs, last 5 green `staging` pushes, same ids as Guards above). Over the last 10 pushes: 33 s and 0 s (200 jobs). About 16 s per job saved against the expected 11 s |
| T-1.3 external-input audit list | | See "T-1.3 and T-1.4 implementation (PR B)" below and `scripts/guards/turbo-test-inputs.json` |
| Unit `test` tasks invalidated by a web-only change (dry-run, of 35) | 1 | 11 |

## Implementation notes

### T-1.2 diagnosis (dry runs, 2026-12-07)

Run from the F1 worktree with `CI=true`; `a` = `test --dry=json -- --shard=1/5`,
`b` = `test --dry=json`, `c` = `build --dry=json`.

| Task | a (with `--shard`) | b (no passthrough) | c (`build`) |
|---|---|---|---|
| `@repo/schemas#build` | `f940acedf7fa2683` | `5fe65caa300fff61` | `5fe65caa300fff61` |
| `@repo/utils#build` | `bb79185421faab93` | `f8192d73f6a2da1b` | `f8192d73f6a2da1b` |
| `@repo/db#build` | `6158f414b5f3f305` | `78a3a804799de1b4` | `78a3a804799de1b4` |

- **Cause: the passthrough reaches `build`.** Between `a` and `b`/`c`, the only field of
  `@repo/schemas#build` that differs (besides `hash`, `cache` and `dependents`, which
  follow from it) is `cliArguments`: `["--shard=1/5"]` against `[]`. `inputs`,
  `environmentVariables`, `hashOfExternalDependencies`, `resolvedTaskDefinition`,
  `command` and `outputs` are identical, and `globalCacheInputs` (global hash, env,
  `globalDependencies`) is identical across the three runs. So it is neither env nor
  `globalDependencies`.
- `b` and `c` share every build hash, so a shard that runs `turbo run build` with no
  passthrough hits the hash the Build job stored. Locally `b`/`c` reported
  `cache.status: HIT`, and `a` reported `MISS`.
- **Fix applied:** the shard and the flags go through `VITEST_SHARD` and `VITEST_ARGS`
  (see T-1.2).
- **First re-measurement was incomplete.** It copied only the `VITEST_*` values of each
  step. The API leg still failed to match: its step also pinned `HOSPEDA_API_URL`,
  `HOSPEDA_SITE_URL` and `HOSPEDA_ADMIN_URL`, which are turbo `globalEnv`, so they are
  hashed into every `#build` (with the old pin `@repo/schemas#build` was `40d283fd...`,
  without it `8ff14a95...`). The pins moved into the `env` option of the vitest `test`
  block in `apps/api/vitest.config.integration.ts`, which applies inside the workers
  after turbo hashed. A probe confirmed it overrides a process value, already at
  setup-file evaluation, and `global-setup.ts` does not read the three URLs.
- **Full-env re-measurement.** Each run sets the workflow-level env (the same in the
  Build job) plus ALL the env of the step, and is compared with a plain
  `turbo run build --dry=json` (`@repo/schemas#build` = `2912b20aaa66b53f` with the
  placeholder workflow values used for the run). No step env var is in `globalEnv` or in
  the build task's `env` any more:

  | Step (full step env) | `#build` tasks | All equal to plain build |
  |---|---|---|
  | unit coverage shard (`VITEST_SHARD`, `VITEST_ARGS`) | 35 | yes |
  | unit shard, no coverage | 35 | yes |
  | packages leg (`HOSPEDA_TEST_DATABASE_URL`, `VITEST_ARGS`) | 26 | yes |
  | service-core leg (+ `VITEST_SHARD`) | 15 | yes |
  | service-core coverage leg | 15 | yes |
  | API leg (`HOSPEDA_TEST_DATABASE_URL`, `HOSPEDA_TEST_REDIS_URL`, `VITEST_SHARD`, `VITEST_ARGS`) | 25 | yes |

  The hashes moved from the first table because `package.json` scripts are build
  inputs.
- **Warning step format.** `scripts/ci/warn-turbo-build-miss.sh` reads turbo's GitHub
  Actions output, which is grouped (`::group::<pkg>:build` followed by a bare
  `cache miss, executing <hash>` line). The `<pkg>:build: cache miss` prefix only
  appears outside Actions. The script handles both and is tested against fixtures.

### T-1.3 and T-1.4 implementation (PR B)

**What changed.**

- `turbo.json`:
  - `test` inputs are `$TURBO_DEFAULT$` and the shared vitest config.
  - `@repo/i18n#build` keeps `$TURBO_DEFAULT$` (see "Review round" below).
  - `test:integration` and `test:integration:coverage` are `cache: true` with `$TURBO_DEFAULT$`
    and the shared vitest config. Coverage keeps `outputs: ["coverage/**"]`; the plain task has
    `outputs: []`, so a hit writes no `.vitest-report` and the summary step reports "every package
    was a cache hit" (exit 0, `if-no-files-found: ignore` on the upload).
  - A `<pkg>#test` or `<pkg>#test:integration` entry per package that reads outside itself. Such
    an entry REPLACES the generic definition, so each repeats `dependsOn`, `outputs`, `env`
    (and `cache`). `check-vitest-shard-env` predicate (c) now also covers these entries.
- `ci.yml`: job-level `TURBO_INTEGRATION_NONCE` on `test-integration`, set to
  `format('{0}-{1}', github.run_id, github.run_attempt)` when
  `github.ref == 'refs/heads/main' || github.event_name == 'workflow_dispatch'` and to the
  empty string otherwise. It is listed in the `env` of `test:integration`,
  `test:integration:coverage` and every `<pkg>#test:integration` entry, and nowhere else.
- `test:coverage` has the same per-package entries as `test` (same inputs and externals,
  `outputs: ["coverage/**"]`, `VITEST_*` env); the generic `test:coverage` also takes the
  default inputs and the shared vitest config.
- `scripts/check-turbo-test-inputs.ts`, its test and `scripts/guards/turbo-test-inputs.json`
  (the frozen readers and the declared globs), its own Guards step and `check:guards`.

**How the audit was done** (no execution of the suites):

1. Resolve every `'../'` string literal of every test file and helper in the integration and
   unit scopes against the file directory. Anything that lands outside `apps/<x>` or
   `packages/<x>` is external.
2. For each package, take the `^build` closure of its turbo task from `--dry=json`. An external
   inside that closure is in the hash through the dependency's `build` ONLY IF that `build` has
   `$TURBO_DEFAULT$` in its inputs. `@repo/i18n#build` did not (it listed the locale JSON and one
   script), so the i18n TypeScript source, which the package exports, was in no hash. Guard
   predicate (h) now fails a narrowed `build` that is not listed with a reason. An external
   outside the closure, or outside any package (`scripts/`, `CLAUDE.md`, root `package.json`,
   `.github/workflows/ci.yml`), is declared.
3. Check what fs and process calls do with a root derived from `../..` (`REPO_ROOT`, `workspaceDir`,
   `process.cwd()`, a `join(PKG_ROOT, '../..')` with an unknown base):
   `git ls-files` over every `package.json`, `readdirSync` over `apps/`, `pnpm --filter ... seed`.
4. Bare `@repo/x` imports were checked against the closure too. Every hit outside it is a doc
   comment, not an import (there is no tsconfig `paths`), so none was declared.

**A glob over `$TURBO_ROOT$` does not honour `.gitignore`.** `$TURBO_ROOT$/packages/**` pulled
`dist/`, `.turbo/turbo-build.log`, `node_modules/.bin` and the generated `packages/i18n/src/types.ts`
into the hash (193, 62, 7 and 1 files). Those exist in some jobs and not in others, so the hash would
never match between the job that built and the job that tests. Every override that adds a root glob
carries the same eleven negative globs (`GENERATED_EXCLUDES` in the guard, enforced by predicate (e)).
With them the declared inputs are exactly the git-visible files (checked against
`git ls-files --cached --others --exclude-standard`: 0 extra files for api, web, service-core, i18n).

**Declared inputs, integration (`test:integration`).**

| Package | Declared (all `$TURBO_ROOT$/...`) | Read by |
|---|---|---|
| `hospeda-api` | `apps/**/*.ts`, `apps/**/*.tsx`, `packages/seed/src/**` | `plan-publication-invalidates-cache.test.ts` walks every `apps/` source for `publishPlanVersion` importers; tests import seed `data-migrations` and `rolePermissions.seed` |
| `@repo/db` | `**/package.json`, `CLAUDE.md`, `scripts/**`, `packages/ai-core/src/**`, `packages/seed/src/**` | `payments-absorbs-no-table` lists every manifest through git; `legacy-schema-migration-from-empty` reads `CLAUDE.md` and `scripts/check-seed-dual-write.sh`; tests load `scripts/guards/*.json`, `scripts/production-catalog/**`, `scripts/generate-catalog-sql.ts`; ai-core usage queries and the content-moderation seed are imported |
| `@repo/seed` | `package.json`, `pnpm-workspace.yaml`, `scripts/**`, `apps/api/src/data/whats-new/**`, `apps/api/src/utils/whats-new/**`, `apps/web/src/config/**`, `apps/web/src/lib/**` | `pnpm db:migrate` and `pnpm --filter @repo/seed seed` run from the root; `scripts/production-catalog/catalog.ts`; the HOS-1822 test imports the web tours config and the API whats-new catalog |
| `@repo/verticals` | `scripts/**`, `packages/seed/src/catalog/**` | `production-catalog-direction.test.ts` imports `scripts/production-catalog/catalog.ts`, which imports the seed catalog |
| `@repo/service-core` | none | everything it reads is in its `^build` closure (db, test-clock, ...) |

Everything under `packages/db/src/migrations/**` and `packages/db/scripts/**` reaches the other four
packages through `@repo/db#build` (default inputs). `apps/api/.env.local` (read by seed tests) is
gitignored and absent in CI.

**Declared inputs, unit (`test`).** `$TURBO_ROOT$/apps/**`, `packages/**` and `scripts/**` for the
packages whose guard tests scan the repo: `hospeda-api`, `hospeda-web`, `@repo/service-core`, `@repo/db`,
`@repo/config`, `@repo/email`, `@repo/payments`, `@repo/test-clock`, `@repo/billing-verticals-contract`
and `@repo/notifications`. Plus `package.json`, `pnpm-workspace.yaml` and `tsconfig.json` for api; `docs/analytics/**`,
`pnpm-lock.yaml` and `package.json` for web; `.env.example` for config. Narrow lists:
`@repo/feedback` (`apps/**`), `@repo/help` (root `package.json`, `pnpm-workspace.yaml`), `@repo/i18n`
(seed PoI data and manifest, the service-core promo dir, `scripts/zod-keys-inventory.json`,
`scripts/extract-zod-keys.ts`), `@repo/schemas` (seed event data and catalog, i18n locales,
feedback src, `scripts/production-catalog/**`, the HOS-2780 examples), `@repo/portal-routes`
(`apps/web/src/pages/**`), `admin` (api alliance routes, service-core newsletter src and test),
`@repo/content-moderation` (db and schemas src, through vitest aliases) and `@repo/seed`
(`docs/deployment/first-time-setup.md`, `scripts/**` files, `apps/web/src/lib/icon-map.ts`).

**Dry-run evidence** (hashes from `turbo run <task> --dry=json`, `CI=true`, 2026-12-07):

- All five integration tasks are cacheable (`cache: true`, hash differs per task).
- Appending a newline to one declared external changes exactly the tasks that declare or inherit it:

  | File touched | `test:integration` hashes that changed |
  |---|---|
  | `packages/db/src/migrations/0001_*.sql` | db, seed, service-core, verticals, api |
  | `packages/db/src/migrations/extras/001-*.sql` | db, seed, service-core, verticals, api |
  | `packages/db/package.json` | db, seed, service-core, verticals, api |
  | `packages/seed/src/data/<one fixture>.json` | db, seed, api |
  | `packages/i18n/src/locales/es/about.json` | seed, service-core, api |
  | `packages/ai-core/src/capabilities/embed.capability.ts` | db, seed, api |
  | `scripts/production-catalog/catalog.ts` | db, seed, verticals |
  | `scripts/guards/transition-tables.json` | db, seed, verticals |
  | `scripts/check-additive-migrations.ts` | db, seed, verticals |
  | `apps/web/src/lib/__tests__/account-roles.test.ts` | seed, api |
  | `apps/api/src/routes/.../disable-reputation.ts` | api |
  | `CLAUDE.md` | db |
  | root `package.json` | db, seed |
  | `apps/web/README.md`, `docs/guides/README.md` | none |

- `#build` hashes are unchanged for each CI test leg with its exact step env plus the workflow env,
  with the nonce empty and set to `999-1`: unit coverage shard (35 `#build` tasks), unit shard
  (35), packages leg (26), service-core leg (15), service-core coverage leg (15), API leg (25). All
  equal to a plain `turbo run build --dry=json` (0 differ in 12 of 12 runs). The unit coverage leg
  (35 `#build` tasks) is one of them, with the new `test:coverage` entries in place.
- Nonce hashing (`turbo run test:integration test:integration:coverage --dry=json`, five packages):
  an unset variable, an empty one, `123-1` and `123-2` give four different hashes for each of the 10
  integration tasks (e.g. `@repo/verticals#test:integration` d02bac14, 2d1a9665, 16b201a3, 82338d06).
  The empty value is deterministic (two runs, same hash) but differs from unset, so CI always sets
  the variable: PR and staging runs hash with `=""` on every run. All `#build` hashes are identical
  across the four cases.
- Coverage parity (dry-run, 35 tasks): touching `scripts/production-catalog/catalog.ts` changes the same
  12 packages' hashes for `test` and for `test:coverage`; touching
  `apps/web/src/lib/__tests__/account-roles.test.ts` changes the same 11 for both.
- Unit side, same one-line probe (dry-run, 35 `test` tasks): `apps/web/src/lib/__tests__/account-roles.test.ts`
  invalidated 1 task before and 11 now. `scripts/production-catalog/catalog.ts` invalidated 0 before and
  12 now: 12 packages read it and none had it in its hash, which is the stale-hit risk this change closes.

**Findings and decisions** (owner, 2026-12-07):

1. **Unit hit rate: accepted.** The 10 repo-scanning packages (api, web, service-core, db, ...) now miss
   on any `apps/**`, `packages/**` or `scripts/**` change: a web-only change invalidates 11 of 35 `test`
   tasks (was 1), and `catalog.ts`, read by 12 packages that had it in no hash, invalidates 12 (was 0).
   F2/F8 recover the hit rate by moving the repo-wide scans to the Guards job.
2. **`--force` rejected for a per-run nonce.** `--force` is run-wide, so on `main` and dispatch every
   `#build` would re-execute inside each integration leg. The nonce touches the integration tasks only,
   so those show `cache miss` and the builds still `cache hit`. The guard (predicates f and g) fails
   when an integration task, overrides included, loses the nonce, and when it reaches `globalEnv`,
   `globalPassThroughEnv` or any other task.
3. **`!**/*.md` and `!docs/**` were no-ops and are removed.** `test` depends on the package's own `build`,
   whose hash includes the markdown, so a README change invalidated the package's test anyway (probe:
   `packages/utils/README.md` invalidated 23 of 35). Dropping them left every hash as before.
4. **`test:coverage` has the same externals as `test`** (it runs on `main` pushes and on PRs to `main`).
   It now carries the same per-package entries; the guard's data file declares them under
   `test:coverage` and `check-vitest-shard-env` checks their `VITEST_*` env.
5. **The plan-publication scan makes api integration miss on any `apps/**/*.ts(x)` change**, web and
   admin included. It is a static guard living in the integration suite; moving it to Guards removes
   the `apps/**` declaration.
6. **Not in any hash:** Node, Postgres 15 and Redis 7 image versions, and the clock. A cached green
   cannot notice a test that starts failing with the date; `main` and dispatch runs carry the nonce for that reason.
7. **Resolved in the review round: `@repo/i18n#build` narrowed inputs** (see below).

### Review round (2026-12-07)

**B1, the i18n narrowing.** `6da8fb1065` ("stop tracking generated types.ts") added
`@repo/i18n#build` with `inputs: ["src/locales/**/*.json", "scripts/generate-types.ts"]` and
`outputs: ["src/types.ts"]`. The narrowing was about the task's own purpose: the build only generates
`src/types.ts` from the locales, so only those files seemed to matter. No cycle was involved. The
generated file is gitignored, and default inputs already skip gitignored files, so the build's own
output never entered its hash. It was a mistake for every consumer: the package exports TypeScript
source (`main: ./src/index.ts`), so `src/api-errors.ts` and the rest were in no hash that depends on
`@repo/i18n#build`. Now: `inputs: ["$TURBO_DEFAULT$", "!src/types.ts"]` (the negative glob only states
the output explicitly), `dependsOn` and `outputs` unchanged. `admin#build` already had
`$TURBO_DEFAULT$`, so it needed nothing; `build` and `admin#build` are checked by predicate (h) and
`buildInputExceptions` is empty.

Dry run, appending a newline to `packages/i18n/src/api-errors.ts`, then restoring it: `@repo/i18n#build`,
`hospeda-api#test:integration`, `@repo/service-core#test:integration`, `@repo/seed#test:integration`,
`admin#test` and `@repo/auth-ui#test` change (50 tasks in all, 9 of them `#build`);
`@repo/db#test:integration` does not (db does not depend on i18n). `@repo/feedback#test` does not change
either: it has no `@repo/i18n` dependency and no file of the package mentions i18n. `#build` hashes of
the 6 CI legs, with their exact env and the nonce both empty and set, still equal a plain
`turbo run build` (0 differences in 12 runs).

**B2.** `apps/api/test/static-guards/integration-suite-coverage.guard.test.ts` reads
`.github/workflows/ci.yml` through `join(API_ROOT, '../../.github/workflows/ci.yml')`. The file is now
in `hospeda-api#test` and `hospeda-api#test:coverage` (`$TURBO_ROOT$/.github/workflows/ci.yml`), in
`readers` and in `declared`. Touching `ci.yml` changes exactly those two hashes. A search for other tests
naming `.github`, `docs/`, `.specs` or `.claude` found no other read (the hits were URLs and comments);
the `.specs` and `docs/` reads of schemas, seed and web were already declared, and
`apps/web/test/integration/lighthouse-config.test.ts` reads `apps/web/docs/**`, which is inside its own
package.

**S1.** Detection moved to `scripts/lib/turbo-test-readers.ts` and now also flags `join`/`resolve` calls
that climb out of their base (a file-directory base is measured by total hops, any other base is flagged
as soon as it climbs), `process.cwd()` and repo-root names, next to a read API. A file whose derived roots
all stay inside its package carries the comment `turbo-inputs: package-internal`, which silences only
these heuristics, not a literal that leaves the package. Re-freezing found 31 new hits (216 readers now):
19 internal (annotated: cwd or `__dirname`-relative reads of the package's own `src`, `*.css` and
migrations) and 12 external:

| New reader | Reads | Task |
|---|---|---|
| `apps/api/test/static-guards/integration-suite-coverage.guard.test.ts` | `.github/workflows/ci.yml` | api `test` |
| `apps/api/test/routes/partners/partner-presence-moderation-gate.guard.test.ts` | `globSync` over `apps/api/src` and `packages/db/src` | api `test` |
| `apps/web/test/components/auth/OAuthConsent.client.test.tsx` | `packages/i18n/src/locales/*/auth.json` | web `test` |
| `apps/web/test/integration/cjs-esm-bridges.test.ts` | the pnpm store under `node_modules/.pnpm` (resolved dependency versions, covered by `pnpm-lock.yaml` and the package manifests) | web `test` |
| `apps/web/test/lib/i18n-client-namespaces.guard.test.ts` | `packages/i18n/src/api-errors.ts`, `apps/web/src/lib/forms/field-errors.ts` | web `test` |
| `apps/web/test/pages/newsletter-unsubscribe-link-target.guard.test.ts` | repo scan of the scanned roots | web `test` |
| `apps/web/test/static-guards/old-billing-client-removed.guard.test.ts` | `apps/api/src/routes` | web `test` |
| `apps/web/test/static-guards/removed-old-billing-urls.guard.test.ts` | a repo-wide grep from the root | web `test` |
| `packages/db/test/integration/payments-absorbs-no-table-from-empty.test.ts` | every `package.json` in the repo (git) | db `test:integration` |
| `packages/db/test/integration/purged-closed-list-from-empty.test.ts` | `scripts/guards/purged-closed-list.json` | db `test:integration` |
| `packages/email/test/templates/user-layout-parts.test.tsx` | `apps/web/public`, `packages/notifications/src` | email `test` |
| `packages/service-core/test/services/billing/coverage/b9a-sources-composition.guard.test.ts` | files under the repo root | service-core `test` |

All 12 were already covered by the declared wide globs except the first one (the `ci.yml` path).

**S2.** Each reader is bound to a task by path (`taskOfReader`: the integration vitest configs' includes
are integration, everything else is `test`, and unit readers also require `test:coverage`). The guard
requires `declared[pkg][task]` for that exact task, or an `emptyReasons["<pkg>#<task>"]` entry with a
reason. `@repo/service-core#test:integration` is listed that way (closure only).

**S3, what the cache does and does not notice.**

- On PR and staging runs, the Postgres 15 and Redis 7 image tags, the Node patch version and the clock
  are not hashed, so a cached green cannot notice a change in any of them.
- A staging push whose tree equals the PR's merge tree replays integration on purpose: that is the saving
  AC-F1-3 measures, and the tree is the same input that already passed.
- `main` and `workflow_dispatch` runs carry the per-run nonce and so always execute: they are what catches
  drift in the things the hash cannot see.

**Nits.** `GENERATED_EXCLUDES` gained `**/build/**`, `**/tmp/**`, `**/.vite/**`, `**/test-results/**`,
`**/playwright-report/**`, `**/.next/**`, `**/.nitro/**`, `**/.vinxi/**` and `**/*.tsbuildinfo`; no
tracked file under `apps/` or `packages/` matches any of them (a test checks it; the tracked
`.vitest-report` fixtures under `scripts/__tests__/fixtures` are excluded by an older entry and belong to
the root scripts tests, which no turbo task reads). The guard's test also runs one task's dry run and
asserts that every hashed input is visible to git. The override filter in `check-vitest-shard-env.ts`
is simplified, and the "(fill during implementation)" suffix is gone from the Measurements heading.

### T-1.5 note

- No timeout change: `timeout-minutes: 30` stays.
- `apps/api/vitest.config.integration.ts` `--max-old-space-size=8192` to `4096` is
  deferred to F5 (once it runs 3 workers). It is not changed here.
- Typecheck OOM is mitigated by `--concurrency=3` (#4955) and is tracked only through
  ci-timings.
- **Accepted exception (owner, 2026-12-14).** PR #5127 raised the unit job to 50 min
  on the **coverage path only**. That path covers the coverage run of a promotion and the
  on-demand or weekly coverage watch. On a cold turbo cache, its shards were cut at 30 min,
  which left the watch with no data. The everyday PR and push path keeps
  `timeout-minutes: 30`. The rule "do not raise the cap" still applies to that path.

### T-1.7 implementation (PR C)

**What changed.** `guards` is now `guards-1` (`Guards (1/2)`) and `guards-2` (`Guards (2/2)`),
running in parallel. The cut is **contiguous**: `guards-2` is the tail of the old job, in the same
order, so the diff is a move and the older single-job wiring tests keep their order assertions. The
cut sits between `check:succession-first-charge` and `check:succession-retention`. Nothing about a
step changed: names, `if:`, `env:` and `run:` are the old ones. `ci-pass` lists both jobs in `needs`
and reads `needs.guards-1.result` and `needs.guards-2.result`; no other job needed `guards`.

**Deviation from the design text.** The design named the jobs by theme (`guards-static`,
`guards-tests`). Measured, that cut gives ~366 s and ~219 s, so it fails AC-F1-7 on the first job.
The balance comes from a contiguous cut instead, and the jobs are named by position. The theme is
still visible: the second job holds the i18n, env and drift checks, `test:scripts` and the bun
suites.

**Measured basis.** Six green `staging` runs, between 2026-12-07 16:09 and 2026-12-08 02:05 UTC (run ids 47853307700, 47886698388,
47939593650, 47957143982, 47964900771, 47966483007). Per-step durations come from the job logs
(`gh run view -R qazuor/hospeda --job <id> --log`), as the time between one `##[group]Run ...` line
and the next, because the jobs API rounds a step to whole seconds (a 0.6 s guard reads 0 or 1). The
median per step is over the 6 runs.

| | `guards-1` | `guards-2` |
|---|---|---|
| Guard run steps | 63 | 51 (the bun suites and the report tail included) |
| Steps in the job file | 68 | 57 |
| Heaviest steps | `check:business-line-decisions` 68.9 s, `check:venue-retired-word` 19.0 s, `check:decision-rereads-by-id` 6.6 s, `check:reconciliation-mark-discipline` 6.6 s | `pnpm test:scripts` 106.7 s, `check-bare-cloudinary-img.sh` 38.3 s, `check-schema-drift.sh` 12.7 s, `env:check:registry` 11.8 s, bun suites 7.1 s |
| Work (median) | 223.3 s | 221.8 s |
| Fixed preparation (job setup, checkout 16.6 s, baseline, setup composite ~41 s) | 57.4 s | 55.6 s (no G8 step) |
| Post steps and cleanup | ~11 s | ~12 s (adds the report upload) |
| **Estimated job wall, median over the 6 runs** | **292 s** | **290 s** |
| Old single job, same runs | 516 s (median wall) | |

Per run, the two halves simulate at 365/363, 334/332, 278/271, 306/298, 277/282 and 253/238 s (the
two slowest are consecutive runs of the same SHA, a push and a dispatch). So the median meets AC-F1-7
(<= 300 s) with only ~8 s of margin, and 2 of the 6 runs would still be above 300 s. T-1.6 below
returns about 11 s per job, which moves the median to ~281 s. AC-F1-7 still needs its 5 **real** runs
of `ci-timings --jobs Guards` after the PR merges.

**What the split costs.** The second job repeats checkout with full history (16.6 s), the baseline
step and the setup composite (~41 s, of which install is 20.6 s): about 57 s of runner time, plus
~11 s of post steps. One more runner per run, about +4.9 runner-minutes, is the price of cutting the
wall by ~220 s. The bun suites and the vitest report summary live with `test:scripts` in `guards-2`,
so the report is produced once; its artifact keeps the name `vitest-report-guards`.

**Not done on purpose.** `guards-2` keeps `fetch-depth: 0`. Several guards read git history
(`migration-when-order`, additive migrations, the seed dual-write and drop-column checks, the umbrella
target, the help lock), and a shallow checkout would turn them into fail-open checks. Whether a half
without a baseline consumer could go shallow (checkout is 16.6 s) is a follow-up that needs a
step-by-step audit of which guards read history. One guard, `check:business-line-decisions`, is 31%
of `guards-1`'s work (68.9 s); it is the first candidate if a second round of balancing is needed.

**Guard.** `scripts/__tests__/ci-guards-split.test.ts` (it runs in `test:scripts`, inside
`guards-2`) fails when:

1. a command chained by `pnpm check:guards` is run by neither job (it compares the script body each
   step resolves to, so `bash scripts/...` and `pnpm env:check:registry` count for their `check:*`
   twins);
2. a command runs twice, in both jobs or twice inside one, except the declared preparation
   (`bash scripts/resolve-ci-baseline.sh`); the key includes `working-directory`, so the two
   `bun test` steps are not a duplicate;
3. `ci-pass` does not list both jobs in `needs`, still needs the retired `guards`, or its
   `Aggregate result` script, **executed** with fake results, exits 0 when either Guards job is
   `failure`, `cancelled` or `skipped`, or non-zero when everything succeeded;
4. a job name does not start with `Guards`, so `ci-timings --jobs Guards` and `hops ci` stay
   readable.

Rules 1 and 2 read `run:` block scalars (`run: |`) as well as one-line commands, so a guard
written either way counts. No YAML parser is available to `scripts/` (`yaml` belongs to
`packages/help` only), so the parsing is text based. Each rule is also proved by an in-test mutation.
An order assertion across the two jobs means nothing, because they run in parallel. The helper `scripts/__tests__/helpers/ci-guards-jobs.ts`
hands the two jobs, concatenated in file order, to the 45 older wiring tests that used to read
`guards`; none of their assertions was weakened (a step may now be in either job).

**Other references.** `hops verify` (`scripts/client-tools/src/commands/verify/verify.ts`) read the
job `guards` from this workflow: left alone it would have silently skipped every guard. It now plans
`guards-1` and `guards-2`, and `--only guards` still means both. `ci-timings` matches job names by
regex, so `--jobs Guards` selects both and the timeout lookup resolves `Guards (1/2)` and
`Guards (2/2)` (asserted in `ci-timings.test.ts`). `CLAUDE.md` ("Guards") says two jobs now.

**Mutations** (on the real `ci.yml`, restored by edit): replacing the `check:succession-retention`
run by an `echo` fails rule 1; adding `pnpm check:commercial-values` to `guards-2` fails rule 2;
removing `guards-2` from the `ci-pass` needs fails rule 3; turning the `||` before the guards-2
check into `&&`, and appending `|| true` to it, fail the executed aggregation (6 and 1 violations).
Rule 4, block scalars and in-job duplicates are mutated in-test.

### T-1.6 decision

**Decision: adopt one change, and only that one.** In `.github/actions/setup/action.yml` the cache
key hashes `pnpm-lock.yaml` instead of `**/pnpm-lock.yaml`. Nothing else in the setup changes.

**Measurements** (6 green `staging` runs; the Guards job logs for the sub-steps, the jobs API for
all jobs of each run, 114 successful job instances).

| Piece of fixed cost | Median | Rule | Verdict |
|---|---|---|---|
| Setup composite, whole step | 39 s (114 jobs); 41 s (Guards) | | |
| `actions/setup-node` | 1.95 s | | nothing to cut |
| `pnpm/action-setup` | 1.33 s | | nothing to cut |
| `pnpm store path` | 0.73 s | | nothing to cut |
| Key evaluation before the cache step | 1.5 s (1.05 to 1.9) | | gone with the literal path |
| `actions/cache` restore (549 MB, hit) | 14.95 s | | keep: without it the install downloads 2051 packages |
| `pnpm install --frozen-lockfile` | 20.6 s (14.8 to 25.1) | install >= 25 s: no | no `node_modules` cache |
| `pnpm/action-setup` post step (prune) | 0.14 s ("Pruning is unnecessary") | prune >= 5 s: no | nothing to cut |
| `actions/setup-node` post step | 0.13 s | | nothing to cut |
| **`actions/cache` post step, on a hit** | **10.6 s** (7.0 to 13.9) | saves >= 10 s: yes | **adopt** |
| Post of the whole setup composite | 10.0 s (114 jobs; p10 7, p90 14) | | |

**The `hashFiles` suspicion is confirmed, and it is the post step, not the main one.**

1. In the post step of `actions/cache` the delay between the runner's `start-action` line and the
   action's first output (`Post job cleanup.`) is 6.9 to 13.7 s (median ~10.5), while the post steps
   of `setup-node` and `pnpm/action-setup`, which have no expression input, take 0.00 s. The action's
   own work after that is ~0.1 s: it only prints "Cache hit occurred on the primary key ... not
   saving cache". The 10 s is the runner, before the action starts. The runner evaluates a step's
   `with:` expressions again for its post step, and by then the install has created `node_modules`.
2. The same glob measured with `@actions/glob` (the library behind the runner's `hashFiles`) on the
   installed worktree: `**/pnpm-lock.yaml` 6.2 to 6.7 s; `**/pnpm-lock.yaml` plus
   `!**/node_modules/**` 7.0 to 7.4 s (the exclusion does **not** prune the walk); `pnpm-lock.yaml`
   0.00 s. On a fresh tree without `node_modules` the recursive glob takes 0.75 to 0.82 s, which
   matches the 1.5 s pre-install gap on the slower runner. 6.3 s locally against ~10 s in CI is
   consistent with a runner about 1.5x slower.
3. The three patterns return the same hash (`d46418b470f18f4b...`, the one in every CI cache key),
   and the repo tracks one lockfile (`git ls-files` finds only `pnpm-lock.yaml`). The key is therefore
   unchanged, so the existing cache entry keeps hitting. No invalidation, no cold run.

**Expected saving per job:** post ~10.0 s (leaving ~0.3 s) plus the ~1.5 s pre-install key, about
11 s on the median job (the rule asks for >= 10 s). The margin is thin, so it needs its after-values:
run `ci-timings` over the first 5 green `staging` runs after merge and compare the setup and post step
medians with the table above. Across the jobs of a run that is ~3.5 runner-minutes, and ~11 s off
every serial hop of the critical path (build, tests, `ci-pass`).

**What was not done.**

- The same `hashFiles('**/pnpm-lock.yaml')` was inline in `validate-docs.yml`, `lighthouse.yml`,
  `e2e-nightly.yml`, `e2e-local.self-hosted.yml` and `e2e-pr.yml`, and is in the examples of
  `docs/deployment/ci-cd.md`. Decided by the owner on 2026-12-14: see "Follow-up applied" below.
  The `ci-cd.md` examples were left as they are.
- `hashFiles` documentation was not read through context7 (not reachable from this run); the claims
  above rest on log timestamps and the `@actions/glob` experiment, not on documented behaviour.
- A `node_modules` cache is not adopted (install is 20.6 s, below the 25 s threshold).
- A regression test pins the literal path and the single lockfile:
  `scripts/__tests__/ci-setup-cache-key.test.ts`.

**Follow-up applied (HOS-2825, owner decision 2026-12-14).** Audit of the five workflows: none of
them uses the composite `./.github/actions/setup`. Each has its own inline `pnpm store path` +
`actions/cache` steps with the `**` key, so none was already covered. All five now use
`hashFiles('pnpm-lock.yaml')`.

| Workflow | Uses the composite | Verdict |
|---|---|---|
| `validate-docs.yml` | no (inline) | changed |
| `lighthouse.yml` | no (inline) | changed |
| `e2e-nightly.yml` | no (inline) | changed |
| `e2e-pr.yml` | no (inline) | changed |
| `e2e-local.self-hosted.yml` | no (inline) | changed |

The key string is unchanged in value (single lockfile), so existing caches keep hitting. The
regression test now pins the literal path in each of the five files too. The saving per job is the
~10 s post-step walk measured above; it was not re-measured on these workflows.

### T-1.7 real runs and follow-up (PR D)

**Real runs after PR C.** These are the first 3 runs on the split: PR C's own run 47974138679, staging push
47979318291 and PR run 47991083997.

| Job | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| `Guards (1/2)` | 326 s | 331 s | 331 s |
| `Guards (2/2)` | 334 s | 323 s | 263 s |

The simulation was about 35 s low per job. Together the two jobs need about 650 s, so no cut puts both
under 300 s.

**What PR D changes.**

- **`check-bare-cloudinary-img.sh`.** The GitHub runners have no `rg`, so CI ran the fallback. That
  fallback squashed every file with `tr` and piped it to `grep -E`: two processes per file over
  about 3200 files, 45 s in run 47979318291. It is now one `find -print0 | xargs perl -0777` pass.
  - It reads each file whole, so the pattern still spans lines.
  - It takes 0.04 s over the real tree and gives the same verdict.
  - The ripgrep path, which only local machines take, put its extension glob last. A later
    ripgrep glob overrides an earlier one, so test files came back in. The glob now comes first.
  - `scripts/__tests__/check-bare-cloudinary-img.test.ts` runs both paths over fixture trees. It
    fails if the fallback stops matching (verified by mutation).
- **Cut.** `check:system-actor-factory`, `check:reconciliation-mark-discipline`,
  `check:held-payment-readers`, `check:succession-predecessor` and `check:succession-first-charge`
  (about 28 s) move from the end of `guards-1` to the start of `guards-2`. The cut stays
  contiguous. The new boundary is between `check:vertical-context` and
  `check:system-actor-factory`.
- **Expected.** About 303 s and 306 s. This uses run 47979318291's step times minus the 45 s.

**Tried and dropped.** In `check:business-line-decisions`, sharing parsed source files across its
per-package programs cut it from 96 s to 69 s on an older tree, with identical output. On the current
`staging` tree it exhausts the default Node heap. Caching only `.d.ts` files gave no gain. The
unchanged guard already peaks at about 4 GB RSS locally, so it is an OOM risk as the repo grows.
That is filed as a follow-up and is not part of this PR.

**AC-F1-7.** The owner decided on 2026-12-08 to move the ≤ 300 s clause to F7 (HOS-2808). The two-job
and `ci-pass` parts are met here. F7 takes the guards out of vitest, which removes the heaviest step
of `guards-2` (`pnpm test:scripts`, about 130 s).

## F1 after-measurements (2026-12-14)

Measured on 2026-12-14 with `gh run view --json jobs`, `scripts/ci/ci-timings.ts` and job logs. F1's four PRs
merged as #5003 (2026-12-07 20:18 UTC: shared build hash, Postgres without durability), #5006 (2026-12-08
01:43: hashed test inputs, cached `test:integration`), #5009 (2026-12-08 03:30: Guards split, lockfile cache
key) and #5011 (2026-12-08 16:23: Cloudinary scan, Guards rebalance).

**Read this first.** F2-F8 landed on `staging` between 2026-12-08 and 2026-12-13 (api integration diet, test
deletions, Guards out of vitest). Any "after" taken from the last days mixes those phases with F1. Where a
number can only be attributed to F1 through a narrow window, the window is named and its sample is small.

| AC | Status | Evidence and reason |
|---|---|---|
| AC-F1-1 | MET on the assertions; the gain is **not demonstrated** | The `Tune the integration Postgres (locks, no durability)` step passed in every leg read (`SHOW fsync`, `synchronous_commit`, `full_page_writes` and `max_locks_per_transaction` piped to `grep -qx`; e.g. run 47946476791). Pooled API leg median 1328 s (28 green push and dispatch runs before #5003) against 1224 s (7 runs after #5003 and before #5006): -104 s, -8%, so literally lower. The interquartile ranges overlap (1122-1497 s against 1120-1440 s), two shards got faster (2/4, 4/4) and two slower (1/4, 3/4), and the 7 runs include PR runs while the 28 do not. The 1-3 min per leg that report 02 estimated is not visible. After 2026-12-08 the legs also change for other reasons (cache hits, F4), so no later window isolates durability |
| AC-F1-2 | **Build clause MET; the 15 min clause NOT MET** | Build: in runs 49180126623, 49142202198 and 49162470034 the unit shards logged `cache miss, executing` for the `hospeda-api`, `hospeda-web` and `@repo/service-core` `test` tasks and `cache hit` for all 28 `#build` tasks (job logs 151293362482, 151293362498, 151169867387, 151234990647, 151234990649). Two of the three runs are PRs and one is a push; none is known to have changed `packages/schemas/src`, so these are heavy-test misses, not the exact AC scenario. The integration legs of dispatch 49180089166 (api 1/4) and 49116701545 also show 24 of 24 builds as `cache hit`. Time: the slowest shard of those three runs took 1466 s, 1327 s and 1363 s, and the 166 green runs since 2026-12-12 have median 1353 s and p90 1548 s for the slowest shard. The shared hash removed the rebuild, but the shard is test-bound, which is F8 (unit runtime) |
| AC-F1-3 | MET | Five green `staging` pushes with replayed caches: 49204867185, 49196801591, 49184922841, 49180454611, 49177839431. The slowest integration leg in each is 101, 97, 101, 109 and 102 s (limit 240 s). `test:integration` is `cache hit` in the api 1/4, packages and service-core 1/2 logs of runs 49204867185 and 49196801591 (6 logs). Not checked: that each push had a tree equal to an earlier green PR merge ref; the cache hit itself is the evidence |
| AC-F1-4 | MET | Dispatch run 49180089166 (started by Coverage Watch run 49179994834, `staging`, 2026-12-13 23:39 UTC): in all 7 integration legs every `test:integration` task is `cache miss, executing` (api x4; packages: db, seed and verticals; service-core ran `test:integration:coverage`, also a miss) and every `#build` is `cache hit` (api 24 of 24, packages 23 of 23, service-core 15 of 15). Main push 49081166846 (2026-12-13 07:19 UTC) shows the same in all 7 legs. The earlier dispatch 49116701545 (started by Coverage Watch 49116614048, 2026-12-13 13:40 UTC) shows it in api 1/4 |
| AC-F1-7 | Two jobs and `ci-pass` MET; the 300 s clause NOT MET (moved to F7) | Medians over the last 5 green `staging` pushes (49204867185, 49196801591, 49190682565, 49187658483, 49184922841): `Guards (1/2)` 317 s, `Guards (2/2)` 209 s. Last 10: 316 s and 212 s. Last 20: 291 s and 216 s, so `Guards (1/2)` hovers around the limit as F7 moves steps in and out of it. The owner moved the 300 s clause to F7 (HOS-2808) on 2026-12-08. ci-timings over the last 10 pushes reads 5.3 min and 3.4 min |
| AC-F1-8 | MET | Setup composite 39 s -> 33 s and its post step 10 s -> 0 s, medians over 100 jobs (last 5 green `staging` pushes) and 200 jobs (last 10). That is about 16 s per job against the 10 s rule. The same method over the 6 runs before #5009 gave 39 s and 9 s (the recorded 10 s is rounded). The setup step also contains the install and the cache restore, so its 6 s drop is not all the key change |
| AC-F1-9 | Zero cuts in the 5 measured runs MET; the 2-week clause NOT MEASURABLE YET | ci-timings over the last 10 `staging` pushes reports 0 cuts in every job. Whole window since #5011 (2026-12-08 16:24 UTC): 460 successful or failed runs and 202 cancelled runs read from the jobs API, applying ci-timings' rule (duration >= `timeout-minutes` x 60 - 30 s). One real cut: `Integration Tests (api 2/4)` of PR run 48320589737 (2026-12-09 14:10 UTC, branch `spec/HOS-2926-responder-resena-asistente`) was cancelled at 1818 s inside the step `Run API integration tests (shard 2/4)`. It is not attributed to a file: its vitest report was not read. The other cancelled jobs over their limit are whole-run cancellations (many jobs with the same duration, e.g. 49154759514), not timeouts. Before #5003 the same method found 4 cuts in runs 47794899454 and 47806365994. The 2-week window ends on 2026-12-22 |

**Not re-measured here:** AC-F1-5 (mutation PR) and AC-F1-6 (the `check-turbo-test-inputs` guard). They are
covered by the PR B notes, not by run history.

**Caveats on the data.**

- "Before" for AC-F1-1 is push and dispatch runs only, because PR runs from before 2026-12-07 12:00 UTC were not read.
- Durations are `completedAt - startedAt` from the jobs API, so a job that GitHub starts late is not separated from a slow one.
- The turbo cache hit and miss counts come from job logs (`##[group]<task>` followed by `cache hit` or `cache miss`), not from a turbo summary.

## Deletion ledger

F1 deletes no tests.
