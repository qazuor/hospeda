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
   - Pushes to `main` and every `workflow_dispatch` run with `--force`, through a step
     env `TURBO_FORCE: ${{ github.ref == 'refs/heads/main' || github.event_name == 'workflow_dispatch' }}`.
   - A failed run is never cached, so a flaky failure is not "remembered".
4. **The cutover-db step** (`ci.yml:1154-1156`) does not go through turbo and is
   unaffected; F3 T-3.8 deletes it (OQ-1).

### T-1.4 Correct the unit `test` inputs

- **Change** `"inputs"` to `["$TURBO_DEFAULT$", "!**/*.md", "!docs/**", <audited externals>]`.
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
  a slightly lower hit rate and no stale hits.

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
- **AC-F1-4.** A push to `main`, or a dispatch, runs integration with `--force`. The
  log shows `cache bypass`/`force`.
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
  - Mitigation: the audit, the `--force` valves and the mutation check AC-F1-5; the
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
| T-1.3 | Cache `test:integration` with audited inputs + force valves | M | T-1.2, T-1.4 |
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

## Measurements (fill during implementation)

| Metric | Before (F0) | After |
|---|---|---|
| API integration leg medians | | |
| Packages / service-core leg medians | | |
| Unit shard on full miss (slowest) | | |
| Integration legs on push with identical tree | | |
| Guards wall | | |
| Setup / post step medians | | |
| T-1.3 external-input audit list | | |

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

### T-1.5 note

- No timeout change: `timeout-minutes: 30` stays.
- `apps/api/vitest.config.integration.ts` `--max-old-space-size=8192` to `4096` is
  deferred to F5 (once it runs 3 workers). It is not changed here.
- Typecheck OOM is mitigated by `--concurrency=3` (#4955) and is tracked only through
  ci-timings.

## Deletion ledger

F1 deletes no tests.
