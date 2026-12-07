# F0. Measurement and safety rails

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F0>`.

## Goal

Two things must be true before any phase deletes, moves or parallelises a test:

1. CI produces per-file duration data, and a script turns run history into
   comparable numbers.
2. Local test runs are capped by default, and the caps are enforced.

F0 also clears the cheap hygiene debt: dead husky steps, a duplicated CI step,
and a disabled-test check that misses `.tsx` files.

## Rationale (evidence)

- **There is no per-file timing data today.** Report 01 rebuilt per-file wall times
  from log timestamps at 1 s resolution. Reports 02-05 all name that as the missing
  measurement.
- **Most vitest configs ignore any worker cap.**
  - Only `apps/admin/vitest.config.ts` extends `vitest.shared.config.ts`.
  - About 16 configs set no `maxWorkers`, so they run 15 workers locally (vitest
    default: parallelism minus one). That breaks the guide's formula of 4 × 3 = 12.
- **The env-var override never reaches vitest.** Turbo strict env mode strips
  `VITEST_MAX_FORKS`, because it is not listed in `turbo.json`. That makes the CI
  value (`ci.yml:902`) and the documented local override both inert.
- **`pnpm test:integration` runs at turbo concurrency 10** (`turbo.json:90`).
- **Hooks call things that do not exist.**
  - `.husky/pre-commit:65-83` and `.husky/post-commit:10` call `@repo/github-workflow`,
    which does not exist.
  - `.husky/post-checkout` reads a registry that does not exist.
  - `.husky/commit-msg` runs `pnpm dlx` on every commit.
- **One CI step runs twice.** `ci.yml:619-620` and `ci.yml:629-630` are the same
  step: `check-hospeda-email-domain.sh`.
- **The disabled-test check has a hole.** `ci.yml:699-711` greps only `*.test.ts`, so
  4 hard skips in `.tsx` files pass it.
- **Coverage can only be measured on PRs to `main`** (`ci.yml:934`, `ci.yml:1183`). So
  no deletion PR to `staging` can prove G-11.

## Scope: files to touch

- `.github/workflows/ci.yml`:
  - reporter flags and artifact uploads (unit, integration, `test:scripts`);
  - remove the duplicate step;
  - replace the inline disabled-test step;
  - remove `VITEST_MAX_FORKS: 1` after verification;
  - explicit integration concurrency;
  - a `coverage` dispatch input.
- `vitest.shared.config.ts`: new `resolveTestWorkers`; `resolveMaxForks` deprecated.
- Every vitest config: `apps/*/vitest*.config.ts`, `packages/*/vitest*.config.ts`,
  `scripts/vitest*.config.ts`. That is 42 files, listed by `fd 'vitest.*config' apps packages scripts`.
- `turbo.json`: `globalPassThroughEnv`.
- Root `package.json`: `test:integration`, `test:changed`, `check:*` entries.
- `.husky/pre-commit`, `.husky/post-commit` (delete), `.husky/post-checkout` (delete),
  `.husky/commit-msg`.
- New:
  - `scripts/ci/ci-timings.ts`
  - `scripts/ci/summarize-vitest-reports.ts`
  - `scripts/test-changed.ts`
  - `scripts/measure-test-rss.sh`
  - `scripts/check-vitest-worker-cap.ts`
  - `scripts/check-no-disabled-tests.ts`
- Their tests under `scripts/__tests__/`.
- Move `vitest.shared.config.test.ts` → `scripts/__tests__/vitest-shared-config.test.ts`,
  and delete `vitest.shared.config.test-runner.ts`.
- `.gitignore`: add `.vitest-report/`.
- `docs/guides/test-performance.md`. Root `CLAUDE.md` gets a one-line pointer, in a
  separate docs commit.

## Design

### Duration reports (T-0.1)

- **Flags.** Append `--reporter=default --reporter=json --outputFile.json=.vitest-report/report.json`
  to the passthrough args of:
  - `ci.yml:949-954` (unit, with coverage)
  - `ci.yml:966-967` (unit, without coverage)
  - `ci.yml:1083`, `ci.yml:1088`, `ci.yml:1098`, `ci.yml:1139` (integration)
- **The packages leg.** `ci.yml:1083` uses the root script, so pass the flags after `--`.
- **`test:scripts`.** Gets `--reporter=default --reporter=json --outputFile.json=../.vitest-report/scripts.json`.
- **Upload.** One `actions/upload-artifact@v7` step per job, `if: always()`, named
  `vitest-report-${{ github.job }}-${{ matrix.shard || matrix.suite }}`. Paths:
  `apps/*/.vitest-report/**` and `packages/*/.vitest-report/**`. `retention-days: 14`.
  `if-no-files-found: ignore` (a full cache hit produces none).
- **The integration reporter.** The CLI `--reporter` overrides the config's
  `reporters: ['verbose']` (`apps/api/vitest.config.integration.ts:79`). Verbose output
  is no longer needed for timing; failures still print through `default`.
- **Step summary.** `scripts/ci/summarize-vitest-reports.ts <dir>` runs `if: always()`
  in the same job. It writes a top-20 slowest files table to `$GITHUB_STEP_SUMMARY`,
  plus a `durations.csv` that includes `package,file,durationMs,tests,status`.
- **Expected side effect.** Changing the passthrough args changes the `test` task
  hashes once, so the first run after merge is a full unit miss. Say so in the PR body.

### CI timing tool (T-0.2)

`scripts/ci/ci-timings.ts`, read-only, run with `tsx`:

- **Input:** `--branch`, `--event`, `--runs N`, `--workflow ci.yml`, `--jobs <regex>`,
  `--status success`, `--format md|json`.
- **What it does.** It calls `gh run list --json databaseId,conclusion,event,headBranch,createdAt`,
  then `gh run view <id> --json jobs` for each run.
- **Output.** Per job: n, median, p90 and max duration, and the count of jobs that
  ended at or above `timeout-minutes × 60 - 30` (cuts). Per run: wall time (first job
  start to last job end) and runner-minutes (sum of jobs).
- **Tested logic.** The pure parts take their input from fixture JSON in the shape of
  the audit's `jobs-*.json`: median/p90, cut detection, wall and runner-minutes.

### Worker helper (T-0.3)

The contract is in spec section 7.1.

- **Every config calls it.** Each config imports `resolveTestWorkers` and sets
  `maxWorkers: resolveTestWorkers({ ci, local }).workers`.
- **The CI values reproduce today's behaviour exactly**, so this task changes nothing in CI:

| Config group | `ci` | `local` | Today in CI |
|---|---|---|---|
| hard-coded `maxWorkers: 3` (16 configs) | 3 | 3 | 3 |
| no `maxWorkers` (16 configs) | 3 | 3 | 3 (4-vCPU runner default) |
| admin (`sharedTestConfig`) | 3 | 3 | 3 if `VITEST_MAX_FORKS` is stripped (verify) |
| service-core integration | 3 | 2 | 3 |
| `fileParallelism: false` configs (api integration and e2e, db, seed, verticals integration, cutover-db) | unchanged; the guard accepts `fileParallelism: false` | | 1 |

- **Proving the "stripped" claim before removing the knob.**
  - In CI only (`CI === 'true'`), the helper logs one line per config:
    `[test-workers] <config path>: <n> (<source>)`.
  - The first PR keeps `VITEST_MAX_FORKS: 1` in `ci.yml` and adds both variables to
    `turbo.json` `globalPassThroughEnv` **only in a second commit, after reading the
    first commit's log**.
  - If admin's log shows `3 (ci)` with `VITEST_MAX_FORKS: 1` set, the variable is inert.
    Remove it from `ci.yml:901-902` in the same PR, so that the passthrough does not
    suddenly force every package to 1 worker.
  - If the log shows `1 (VITEST_MAX_FORKS)`, the report was right. Then keep the
    variable but scope it to admin's `ci` value (`ci: 1`), and remove it from the job env.
- **`resolveMaxForks`** stays exported as a deprecated wrapper for one phase, then goes in F9.
- **Guard.** `scripts/check-vitest-worker-cap.ts` fails when a `vitest*.config.ts` under
  `apps/`, `packages/` or `scripts/` has a test block with neither
  `resolveTestWorkers(` nor `fileParallelism: false`, or when it has a numeric
  `maxWorkers:` literal.
  - Wire it as its own Guards step and add it to `check:guards`.
  - It is pre-commit eligible (spec section 6.4), but F7 wires pre-commit.

### Local concurrency (T-0.4)

- The root `"test:integration"` becomes `"turbo run test:integration --concurrency=2"`.
- `ci.yml:1083` changes to `pnpm turbo run test:integration --concurrency=10 --filter=!hospeda-api --filter=!@repo/service-core`,
  so CI keeps today's behaviour.
- The root `test` already has `--concurrency=4`. `test:coverage` and `test:watch` do too.

### `test:changed` (T-0.5)

`scripts/test-changed.ts`, root script `"test:changed": "tsx scripts/test-changed.ts"`.

1. **Base.** The default is `git merge-base HEAD origin/staging`. `--base <ref>`
   overrides it. If `origin/staging` is missing, it prints how to fetch it and exits 2.
2. **Changed files.** The union of `git diff --name-only <base>...HEAD`, `git diff --name-only --cached`
   and `git diff --name-only`, with deleted files dropped.
3. **Map to workspace packages** by longest path prefix, using `pnpm-workspace.yaml`
   globs. Files outside every package go in an `unowned` list (`scripts/` maps to
   `scripts/vitest.config.ts`). The script prints that list and does not run it.
4. **Run each package sequentially**, never in parallel:
   `pnpm --filter <name> exec vitest related --run --maxWorkers=<w> <files…>`.
   `<w>` defaults to 2; `--workers` overrides it, up to the helper cap of 3.
   Changed test files are passed directly.
5. **Integration is excluded by default.** `--integration` adds, per package that has
   `test:integration`, a serial `vitest related --run --config <integration config>`.
6. **`--dry`** prints the plan as JSON and runs nothing.
7. **Exit code** is non-zero when any package run fails. All packages run even after a failure.

Pure functions (`mapFilesToPackages`, `buildPlan`) are unit tested.

### Hygiene (T-0.7)

- **`.husky/pre-commit`.** Delete the step that starts at line 65 ("4. Sync TODO
  comments"), through line 83. Keep steps 0, 1, 1.5 and 2.
- **Delete `.husky/post-commit` and `.husky/post-checkout`.** Both only call missing
  tooling or print a warning.
- **`.husky/commit-msg`:** `pnpm exec commitlint --edit "$1"`.
- **`ci.yml`.** Delete the second `Check published contact addresses use hospeda.com.ar
  (HOS-928)` step (lines 629-630).
- **Replace `ci.yml:699-711`** with `pnpm check:no-disabled-tests`, backed by
  `scripts/check-no-disabled-tests.ts`:
  - it scans `apps/**`, `packages/**` and `scripts/__tests__/**`;
  - in `*.test.{ts,tsx}` and `*.spec.{ts,tsx}`, it looks for `.only(` and for
    `.skip(` that is not part of `skipIf`;
  - it carries a **frozen, shrink-only** allowlist of the 4 current `.tsx` files
    (spec section 5.3), each with a reason that names F3 T-3.2;
  - `apps/e2e` Playwright `test.skip` patterns are excluded, because
    `check-no-unconditional-fixme` owns that.

### Coverage on demand (T-0.8)

- **New input.** `workflow_dispatch.inputs.coverage` (boolean, default false).
- **Extend every coverage condition** (`ci.yml:934`, `956`, `969`, `1087`, `1097`,
  `1112`, `1117`, `1183`) with `|| (github.event_name == 'workflow_dispatch' && inputs.coverage)`.
- **Merge-script check.** On a dispatch run, `merge-coverage.mjs` works unchanged.
  Verify it once, by dispatching on `staging` HEAD.
- **Baseline.** Dispatch on `staging` HEAD and record the per-package line % as the
  G-11 baseline. Post it on HOS-2799 and in the spec's metrics table.

## Acceptance criteria

- **AC-F0-1.** A green `staging` push run uploads `vitest-report-*` artifacts for all 5
  unit shards, all 7 integration legs and the Guards job. Each holds a parseable
  JSON report per executed package, and the step summary shows a top-20 table.
- **AC-F0-2.** `scripts/ci/ci-timings.ts --branch staging --event push --runs 10`
  prints medians that match `appendix.md` A1 within ±10% for the same run IDs, when
  run against the 5 audited runs.
- **AC-F0-3.** Every vitest config resolves its workers through `resolveTestWorkers`, or
  declares `fileParallelism: false`, and `check-vitest-worker-cap` is green in CI. A
  mutation shows the guard fails: re-introduce `maxWorkers: 3` in one config.
- **AC-F0-4.** The CI log shows a `[test-workers]` line per config, with the same
  counts as before the change (table above). Unit shard durations stay within noise:
  medians over 5 runs within ±10% of baseline.
- **AC-F0-5.** On the owner's machine, `HOSPEDA_TEST_MAX_WORKERS=1 pnpm --filter @repo/payments exec vitest run fake-`
  runs with exactly 1 worker, and the default runs with ≤ 3. Verify with
  `scripts/measure-test-rss.sh` and its peak process count. This works because the
  passthrough reaches vitest.
- **AC-F0-6.** L-4 subsets S1-S3 have a recorded baseline: peak RSS sum, peak process
  count and `/usr/bin/time -v` max RSS, posted on `HOS-<F0>`. The default run of S1
  (formerly vitest's default of 15 workers) shows ≤ 4 processes in the peak count
  (3 workers plus the main process).
- **AC-F0-7.** `pnpm test:changed --dry` on a branch that changed one file in
  `packages/payments/src` prints exactly one package with that file. Without `--dry`,
  it runs only the related tests. Unit tests of the mapping are green.
- **AC-F0-8.** `.husky/post-commit` and `.husky/post-checkout` are gone.
  `pre-commit` no longer mentions `github-workflow`. `commit-msg` uses `pnpm exec`. A
  commit on a clean tree completes without any warning line from the removed steps.
- **AC-F0-9.** `ci.yml` contains `check-hospeda-email-domain.sh` exactly once.
- **AC-F0-10.** `check-no-disabled-tests` fails on a new `describe.skip(` in any
  `.tsx` test file (mutation). Its allowlist holds exactly the 4 files.
- **AC-F0-11.** A `workflow_dispatch` with `coverage: true` on `staging` runs the
  coverage paths and Coverage Threshold, and the baseline numbers are recorded.
- **AC-F0-12.** `docs/guides/test-performance.md` has no claim contradicted by
  `turbo.json`, `ci.yml` or the configs. It documents the knobs table from spec
  section 6.5, `test:changed`, `measure-test-rss.sh` and rule L-1.

## Risks and mitigations

- **R-F0-1. Adding the passthrough while `VITEST_MAX_FORKS: 1` is still in `ci.yml`
  would collapse every package to 1 worker.**
  - Mitigation: two-commit procedure (Design, T-0.3), with the log verified in between.
- **R-F0-2. The JSON reporter changes the turbo hash**, so there is one full unit miss.
  - Mitigation: announce it in the PR; merge outside the busiest hours.
- **R-F0-3. Lowering 15 → 3 local workers slows local runs of small packages.**
  - Mitigation: the override is documented; the cap protects the machine (owner requirement).
- **R-F0-4. `env:check:usage` flags the new env vars.**
  - Mitigation: add them to its test-only allowlist in the same PR (spec section 7.2).

## Rollback

Every change is config, scripts or docs. Revert the PR. The worker helper can be
neutralised by setting `HOSPEDA_TEST_MAX_WORKERS` in the job env.

## Local-resource impact

Strictly positive:

- configs that defaulted to 15 workers locally drop to ≤ 3;
- `pnpm test:integration` drops from concurrency 10 to 2;
- the dead hooks no longer start pnpm on every commit and checkout.

## Staging-mergeability

Each PR is independently green. Nothing depends on later phases. CI behaviour is
unchanged, except for the one-time cache miss and the removed duplicate step.

## PR plan

1. `[HOS-<F0>] ci(test): upload per-file vitest duration reports and add the ci-timings tool` (T-0.1, T-0.2)
2. `[HOS-<F0>] chore(test): resolve vitest workers through one helper with local caps` (T-0.3, T-0.4)
3. `[HOS-<F0>] feat(scripts): add test:changed and measure-test-rss for safe local runs` (T-0.5, T-0.9)
4. `[HOS-<F0>] chore(repo): remove dead husky steps, the duplicated CI step, and cover .tsx in the disabled-test guard` (T-0.7)
5. `[HOS-<F0>] ci(coverage): allow on-demand coverage via workflow_dispatch` (T-0.8)
6. `[HOS-<F0>] docs(test): rewrite the local test safety guide` (T-0.6). This one carries `Closes HOS-<F0>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-0.1 | Per-file vitest JSON reports as CI artifacts + step summary | M | — |
| T-0.2 | `scripts/ci/ci-timings.ts` | M | — |
| T-0.3 | `resolveTestWorkers` helper in every config + worker-cap guard | L | — |
| T-0.4 | Local turbo concurrency caps | S | T-0.3 |
| T-0.5 | `pnpm test:changed` | M | T-0.3 |
| T-0.6 | Local test safety guide | S | T-0.3, T-0.4, T-0.5, T-0.9 |
| T-0.7 | Hook and CI hygiene + `check-no-disabled-tests` | M | — |
| T-0.8 | Coverage on demand + G-11 baseline | S | — |
| T-0.9 | `measure-test-rss.sh` + CI and local baselines for the epic | S | T-0.1, T-0.2 |

### T-0.1. Per-file vitest JSON reports as CI artifacts

- **Description:** Design, "Duration reports". It adds the reporter flags, the upload
  steps, `scripts/ci/summarize-vitest-reports.ts` and the `.gitignore` entry.
- **Files:** `.github/workflows/ci.yml`, `scripts/ci/summarize-vitest-reports.ts`,
  `scripts/__tests__/summarize-vitest-reports.test.ts`, `.gitignore`.
- **Definition of done:** AC-F0-1. The summarizer has unit tests over a fixture report:
  2 packages, one failed file, one cached package.
- **Verification:**
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/summarize-vitest-reports.test.ts`
  - then one CI run.

### T-0.2. CI timing tool

- **Description:** Design, "CI timing tool".
- **Files:** `scripts/ci/ci-timings.ts`, `scripts/__tests__/ci-timings.test.ts`,
  fixture `scripts/__tests__/fixtures/ci-timings/jobs-*.json`. The fixture is copied
  from the audit's `jobs-47610853803.json` with names only, no secrets.
- **Definition of done:** AC-F0-2.
- **Verification:**
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/ci-timings.test.ts`
  - `pnpm exec tsx scripts/ci/ci-timings.ts --branch staging --event push --runs 5`

### T-0.3. Worker helper in every config

- **Description:** Design, "Worker helper". Also:
  - move `vitest.shared.config.test.ts` into `scripts/__tests__/`, where `test:scripts`
    runs it in CI, and rewrite it for `resolveTestWorkers`;
  - delete `vitest.shared.config.test-runner.ts`;
  - add `globalPassThroughEnv: ["HOSPEDA_TEST_MAX_WORKERS", "VITEST_MAX_FORKS", "HOSPEDA_TEST_DB_PREFIX"]`
    to `turbo.json`, in the second commit;
  - add `check:vitest-worker-cap` to `package.json` and `check:guards`, plus its own Guards step.
- **Files:** `vitest.shared.config.ts`, 42 vitest configs, `turbo.json`, `package.json`,
  `.github/workflows/ci.yml`, `scripts/check-vitest-worker-cap.ts`,
  `scripts/__tests__/check-vitest-worker-cap.test.ts`,
  `scripts/__tests__/vitest-shared-config.test.ts`, `scripts/check-env-usage.ts` (allowlist only, if needed).
- **Definition of done:** AC-F0-3, AC-F0-4, AC-F0-5.
- **Verification:**
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/vitest-shared-config.test.ts __tests__/check-vitest-worker-cap.test.ts`
  - `pnpm check:vitest-worker-cap`
  - `scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-`
  - never a full suite.

### T-0.4. Local turbo concurrency caps

- **Description:** Design, "Local concurrency".
- **Files:** `package.json`, `.github/workflows/ci.yml:1083`.
- **Definition of done:** the root script carries `--concurrency=2`. The CI packages
  leg passes an explicit `--concurrency=10`, and its duration is unchanged (median of 5,
  ±10%).
- **Verification:** `pnpm turbo run test:integration --concurrency=2 --dry=json | jq '.tasks | length'`.
  This is a dry run; it runs nothing.

### T-0.5. `pnpm test:changed`

- **Description:** Design, "test:changed".
- **Files:** `scripts/test-changed.ts`, `scripts/__tests__/test-changed.test.ts`, `package.json`.
- **Definition of done:** AC-F0-7.
- **Verification:**
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/test-changed.test.ts`
  - `pnpm test:changed --dry`

### T-0.6. Local test safety guide

- **Description:** Rewrite `docs/guides/test-performance.md` §"Machine-Safety
  Concurrency Cap" with the knobs table (spec section 6.5). Add §"Running tests locally
  safely":
  - rule L-1;
  - `test:changed`;
  - targeted commands;
  - `measure-test-rss.sh`;
  - what never to run locally: full package suites, `pnpm test` with raised caps
    while other worktrees run servers.

  Fix the 3 stale claims (spec section 12.1, item 11). Record why vitest is pinned to
  5.0.5 in `pnpm-workspace.yaml`, if git blame answers it; otherwise open a follow-up
  issue and link it. Add a one-line pointer in the root `CLAUDE.md` Testing Standards,
  as its own docs commit.
- **Files:** `docs/guides/test-performance.md`, `CLAUDE.md` (separate commit), `pnpm-workspace.yaml` (comment only).
- **Definition of done:** AC-F0-12.
- **Verification:** `pnpm lint:md:docs`, and a reviewer reads it.

### T-0.7. Hook and CI hygiene

- **Description:** Design, "Hygiene".
- **Files:** `.husky/pre-commit`, `.husky/post-commit` (delete), `.husky/post-checkout`
  (delete), `.husky/commit-msg`, `.github/workflows/ci.yml`,
  `scripts/check-no-disabled-tests.ts`, `scripts/__tests__/check-no-disabled-tests.test.ts`, `package.json`.
- **Definition of done:** AC-F0-8, AC-F0-9, AC-F0-10. The new check is its own Guards
  step and is in `check:guards`.
- **Verification:**
  - `pnpm check:no-disabled-tests`
  - `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-no-disabled-tests.test.ts`
  - one local commit on a scratch branch to observe the hooks.

### T-0.8. Coverage on demand

- **Description:** Design, "Coverage on demand".
- **Files:** `.github/workflows/ci.yml`.
- **Definition of done:** AC-F0-11.
- **Verification:** `gh workflow run ci.yml --ref staging -f coverage=true`, then
  `gh run view <id> --json jobs`.

### T-0.9. RSS sampler and baselines

- **Description:**
  - `scripts/measure-test-rss.sh <cmd…>`: `setsid` the command, sample
    `ps -o rss= -g <pgid>` and the process count every 0.5 s, and print
    `peak_rss_mb=… peak_procs=… wall_s=…` on exit. It also wraps the command in
    `/usr/bin/time -v` and prints its "Maximum resident set size".
  - Capture and post the baselines: `ci-timings` over the last 10 green staging pushes
    and the last 10 green PR runs, the T-0.1 top-50 per job, the L-4 subsets S1-S3, and
    the coverage baseline from T-0.8.
  - Fill the "Baseline" column of the spec metrics table (section 9.2).
- **Files:** `scripts/measure-test-rss.sh`, `scripts/__tests__/measure-test-rss.test.ts`
  (it parses the output of a `sleep` child), spec metrics table.
- **Definition of done:** AC-F0-6. Baselines are posted on `HOS-<F0>` and HOS-2799.
- **Verification:** `bash scripts/measure-test-rss.sh sleep 1` prints the three keys.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| Unit shard medians (10 green staging pushes, `ci-timings`) | 1.1-1.3 min (p90 5.0-7.9, max 14.8-25.4: turbo cache misses) | |
| Unit shard medians (10 PR runs, `ci-timings`) | 7.0-12.1 min (p90 19.5-26.9) | |
| Local S1 peak procs / RSS | 7 procs (4 vitest: main + 3 workers) / 727 MB, 4.2 s | |
| Local S2 peak procs / RSS | 7 procs / 2012 MB, 32.6 s | |
| Local S3 peak procs / RSS | 8 procs / 2698 MB, 45.2 s | |
| Commit hook wall time (scratch commit, 1 `.ts` file) | not measured | |

Local subsets were measured on 2026-12-07 with `scripts/measure-test-rss.sh`, after
PR #4982 (local cap of 3 workers). `peak_procs` counts the whole process group:
`/usr/bin/time`, the two `pnpm` processes, the vitest main process and its workers.
Load average before the runs was 0.7.

## Deletion ledger

F0 deletes no tests. The 4 allowlisted hard skips are resolved in F3 T-3.2.
