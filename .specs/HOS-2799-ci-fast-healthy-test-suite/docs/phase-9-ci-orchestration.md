# F9. CI orchestration

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F9>`.
Hard dependencies:

- F0, for the duration artifacts and timing tool;
- F5, for the final integration durations;
- F8, for the final unit durations.

Soft dependency: F7, for the scripts filter.

OQ-3 is decided: `dorny/paths-filter` plus the turbo cache (owner, 2026-12-06).
OQ-4 is decided: shard counts from measured data, each leg ≤ 8 min (owner, 2026-12-06).
OQ-5 is decided: promotion gate + on-demand dispatch + weekly staging watch (owner, 2026-12-06).
OQ-7 is decided: (c), e2e flakes plus the `e2e-pr.yml` filter and tuning (owner, 2026-12-06).
No decisions remain open for this phase.

## Goal

1. Skip what a change cannot affect.
2. Balance shards by measured duration instead of by path hash.
3. Fix the final shard counts from data.
4. Settle the coverage gate.
5. Close the epic with the metrics table filled.

## Rationale

- **There is no path filter anywhere** (verified, `ci.yml`): a docs-only PR runs all
  integration legs and unit shards.
- **Vitest `--shard` splits by a SHA-1 of the file path, not by duration.**
  - Measured shard medians: 1148/1266/980/1460 s.
  - An LPT simulation over the measured file durations gives 4 shards → 1243 s and
    6 shards → 829 s (report 01).
- **`ci-pass` requires `success` for every job but coverage-check** (`ci.yml:1348-1385`).
  As written, a skipped job would fail it.

## Scope: files to touch

- `.github/workflows/ci.yml`: the `changes` job, `needs`/`if` on the test jobs, `ci-pass`
  logic, the matrix sizes.
- New `scripts/ci/paths-filters.yml` (the filter definitions) and
  `scripts/__tests__/ci-paths-filters.test.ts`.
- New `vitest.duration-sequencer.ts` (root), plus `test-durations/<package>.json` files.
- New `.github/workflows/refresh-test-durations.yml`.
- `.github/workflows/e2e-pr.yml` (T-9.6, OQ-7 = c).
- `vitest.shared.config.ts`: remove the deprecated `resolveMaxForks` and the
  `VITEST_MAX_FORKS` alias.

## Design

### T-9.1 `changes` job and skip-aware `ci-pass`

- **A `changes` job** runs `dorny/paths-filter` (pin by SHA, current major; check the
  current inputs with context7 before writing). It reads `scripts/ci/paths-filters.yml`
  and outputs:
  - `code`: anything outside docs;
  - `api`, `web`, `admin`, `packages`, `db_migrations`, `scripts`, `workflows`;
  - `docs_only`.
- **Gating:**
  - integration legs run when `api || packages || db_migrations || workflows`;
  - unit shards run when `code`;
  - Guards, Lint and Typecheck always run, because they are cheap and are the safety net;
  - CSP Headers runs when `web || workflows`.
- **Full runs, ignoring the filter,** on push to `staging`/`main`, on PRs to `main`, and
  on dispatch. Implement this as the `changes` job outputting `all=true` for those events.
- **`ci-pass`:** every job must be `success` or (`skipped` **and** the `changes` output
  says it was allowed to skip). A job skipped for another reason, such as a failed
  dependency, still fails `ci-pass`.
- **Filter test.** `ci-paths-filters.test.ts` asserts representative paths map to the
  expected outputs, for example:
  - `apps/web/src/x.astro` → web, not api;
  - `packages/db/src/migrations/0200.sql` → db_migrations;
  - `.specs/x.md` → docs_only.

### T-9.2 Duration-based sharding

- **`vitest.duration-sequencer.ts`** extends vitest's `BaseSequencer` and overrides
  `shard(files)`:
  1. read `test-durations/<package>.json` (`{ "<relative path>": ms }`);
  2. assign files by Longest-Processing-Time to `count` bins;
  3. give unknown files the package median;
  4. return the bin for `index`.
  - It must be deterministic: break ties by path.
- **Wire it** as `sequence.sequencer` in every config that is sharded in CI: api
  integration, service-core integration, and the unit configs of the packages the unit
  shards split.
- **`refresh-test-durations.yml`** runs weekly and on dispatch. It downloads the T-0.1
  artifacts of the last 5 green `staging` pushes, computes per-file medians, and opens a
  PR updating `test-durations/*.json`. Its title is
  `[NOSPEC:test-durations] chore(ci): refresh test durations`, so it does not touch the
  epic's Linear issue.
- **Unit tests for the LPT logic**, including determinism and unknown files.
- **Use context7** to confirm the current vitest sequencer `shard` signature before
  implementing.

#### T-9.2 integration wiring (HOS-2884)

PR #5167 wired the sequencer into the unit configs only, so the api 4-way and
service-core 2-way integration legs stayed hash-sharded. This closes that gap.

- **Separate durations per suite.** `IntegrationDurationSequencer` reads
  `test-durations/integration/<package>.json`; unit keeps `test-durations/<package>.json`.
  One shared file would not work: a package's unit and integration files share one vitest
  root, the median fallback would mix weights orders of magnitude apart, and the builder
  rewrites a package's file from whichever suite's rows a run carried.
- **Wired** into `apps/api/vitest.config.integration.ts`,
  `packages/service-core/vitest.integration.config.ts` and
  `packages/db/vitest.config.integration.ts`. The db wiring is inert while the `packages`
  leg runs it unsharded.
- **Fail-safe is the same as unit.** A missing or empty file falls back to vitest's hash
  split, and an unknown file weighs the package median. Tests in
  `scripts/__tests__/duration-sequencer-class.test.ts` prove every file lands in exactly
  one shard in both paths.
- **Turbo.** Every integration task definition now lists `vitest.duration-sequencer.ts` and
  `test-durations/**`. Predicate (i) of `check-turbo-test-inputs` covers every test task,
  because a cached leg with the old split could drop a file.
- **Refresh.** `scripts/ci/fetch-test-durations.sh <dir> <runs> <suite>` replaces
  `fetch-unit-durations.sh`. It reads `vitest-report-test-integration-*` for `integration`.
  `build-test-durations.ts --suite integration` writes the nested directory, and the weekly
  workflow runs both suites.
- **Seed and proof.** The initial `test-durations/integration/*.json` came from the 27
  newest green runs. The shard union equals the full list with 0 duplicates for api
  (402 files, 4 shards), service-core (497, 2) and db (180, 2). It was checked with the
  real configs through `createVitest` and the configured sequencer, without running a
  test. Predicted per-leg sums from the seed data:
  - api: hash 239/181/324/210 s, LPT 239/239/239/239 s;
  - service-core: hash 190/148 s, LPT 169/169 s.

### T-9.3 Final shard counts (OQ-4)

Build a table from the F5/F8 data with the sequencer simulation:

- columns: shard count → predicted slowest leg, runner-minutes, and fixed cost (~2 min per
  extra job);
- rows: api integration, service-core integration, unit.

Pick per OQ-4 = (b): each leg ≤ 8 min, with fixed cost ≤ 40% of a leg. Apply the counts and
measure over 5 runs.

### T-9.4 Coverage gate (OQ-5)

- Keep coverage on PRs and pushes to `main`, plus the dispatch input (T-0.8).
- OQ-5 = (a) + (b): add a weekly scheduled coverage run on `staging`. When a package
  drops below its F0 baseline by more than 0.5 pt, it opens or updates one Hospeda
  issue, using labels per the CLAUDE.md table and never invented ones.

### T-9.5 Retire deprecated knobs

- Remove `resolveMaxForks` and the `VITEST_MAX_FORKS` alias from the helper and from
  `turbo.json` `globalPassThroughEnv`.
- Update the guide.
- `rg -n "VITEST_MAX_FORKS" .` must return only historical docs.

### T-9.6 e2e-pr path filter and Postgres tuning (OQ-7 = c)

- Apply the same `changes` mechanism to `e2e-pr.yml`. Skip e2e on `docs_only` PRs, and
  make the required check pass when skipped. Use a final always-running job that reports
  success when skipped by the filter.
- Apply the F1 T-1.1 Postgres tuning to the e2e Postgres.

### T-9.7 Close-out

- Fill the spec metrics table (section 9.2) with medians of ≥ 10 runs per kind.
- Post it on HOS-2799.
- Verify AC-G1 to AC-G8. Every global AC that is not met gets a follow-up issue with its
  measured gap.

## Acceptance criteria

- **AC-F9-1.** A docs-only PR finishes in ≤ 6 min (G-4), with the integration legs and
  unit shards skipped, and `ci-pass` green. A PR changing only `apps/web/src` skips the
  integration legs and finishes in ≤ 10 min (G-3).
- **AC-F9-2.** A push to `staging` runs every job, regardless of the paths changed.
- **AC-F9-3.** `ci-pass` fails when a job is skipped because a dependency failed. Prove it
  with a scratch PR where `build` fails on purpose.
- **AC-F9-4.** The filter test covers ≥ 10 representative paths, and it fails when a
  filter glob is removed (mutation).
- **AC-F9-5.** With the duration sequencer, the spread between the slowest and fastest
  shard of each sharded suite is ≤ 25% of the slowest (median of 5 runs). It was 33-49%
  (measured).
- **AC-F9-6.** The final shard counts are recorded with the decision table. G-1 and G-5
  are met, or the gap is documented.
- **AC-F9-7.** The refresh workflow opens a valid PR on dispatch.
- **AC-F9-8.** `VITEST_MAX_FORKS` is gone from code and config.
- **AC-F9-9.** The spec metrics table is filled and AC-G1 to AC-G8 are evaluated on
  HOS-2799.

## Risks and mitigations

- **R-F9-1. The filter misses a dependency path**, and a regression merges.
  - Mitigation: full runs on push catch it within minutes of the merge, plus the filter
    test.
  - Every miss found becomes a new filter-test row.
- **R-F9-2. Stale duration files unbalance the shards.**
  - Mitigation: the weekly refresh, and the median fallback for unknown files. Balance
    degrades gracefully, never incorrectly, because every file still runs exactly once.
- **R-F9-3. Required-check configuration conflicts with skipped jobs.**
  - Mitigation: `ci-pass` is the only required check, and it is never skipped.

## Rollback

- Remove the `if:` gates (one PR).
- Remove the `sequence.sequencer` line, which falls back to hash sharding.
- Restore the old matrix sizes.

## Local-resource impact

None, except that T-9.5 removes a knob that was inert locally anyway.

## Staging-mergeability

- T-9.1 lands with full runs preserved on push.
- T-9.2 is invisible until wired.
- T-9.3 is a matrix change.
- Each is green on its own.

## PR plan

1. `[HOS-<F9>] ci: skip jobs a change cannot affect, with a skip-aware CI Pass` (T-9.1)
2. `[HOS-<F9>] ci(test): shard by measured duration` (T-9.2)
3. `[HOS-<F9>] ci(test): set final shard counts from measurements` (T-9.3)
4. `[HOS-<F9>] ci(coverage): weekly staging coverage watch` (T-9.4)
5. `[HOS-<F9>] chore(test): retire VITEST_MAX_FORKS` (T-9.5)
6. `[HOS-<F9>] ci(e2e): skip e2e on docs-only PRs and tune its Postgres` (T-9.6)
7. `[HOS-<F9>] docs(test): close HOS-2799 with the final metrics` (T-9.7). This PR carries
   `Closes HOS-<F9>`. HOS-2799 itself is closed through the project's close-out flow, not
   by a magic word.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-9.1 | `changes` job, gates, skip-aware `ci-pass`, filter test | L | — |
| T-9.2 | Duration sequencer + refresh workflow | L | T-0.1 |
| T-9.3 | Final shard counts | M | T-9.2, F5, F8 |
| T-9.4 | Weekly staging coverage watch | S | — |
| T-9.5 | Retire `VITEST_MAX_FORKS` / `resolveMaxForks` | S | T-0.3 |
| T-9.6 | e2e-pr filter + Postgres tuning | M | T-9.1 |
| T-9.7 | Close-out metrics | S | all |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-9.1 | `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/ci-paths-filters.test.ts`; scratch PRs (docs-only, web-only, failing build) |
| T-9.2 | `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/duration-sequencer.test.ts`; `gh workflow run refresh-test-durations.yml` |
| T-9.3 | `node --import tsx scripts/ci/ci-timings.ts --branch staging --event push --runs 5` |
| T-9.5 | `rg -n "VITEST_MAX_FORKS" --glob '!docs/**' .` |
| T-9.7 | `ci-timings` over 10 runs per kind |

**Definition of done for every task:** its ACs are met and its measurements are posted.

## Measurements

| Metric | Before (after F8) | After |
|---|---|---|
| Docs-only PR wall | 26 min (one probe, 2026-12-12) | 7.9 min; 4.5 min of runner time (n = 12) |
| Web-only PR wall | 55 min (one probe, 2026-12-12) | 31.4 min; 8.0 min of runner time (n = 13) |
| Shard spread per suite (unit) | about 39% raw | 38% raw, 3% normalized for runner speed (5 runs, 2026-12-19) |
| Runner-minutes per push run | 144.6 (F0) | 192.8 on a full miss; 52.5 over all green pushes |

## Deletion ledger

F9 deletes no tests.
