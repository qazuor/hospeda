# F5. Parallel integration suites

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F5>`.
Hard dependencies: F0, for the worker helper and `globalPassThroughEnv`.
Soft dependencies: F1 T-1.1 (Postgres tuning) and F4 (fewer files).
OQ-2 is decided: per-worker databases (owner, 2026-12-06). OQ-8 is decided: new test-only package `@repo/test-db` (owner, 2026-12-06).

## Goal

Every integration suite (api, db, service-core, seed, verticals) runs N workers, each on
its own database cloned from a shared template built once per migration hash:

- N = 3 in CI and 2 locally;
- database names are namespaced per worktree and per run, so parallel worktrees never
  collide and the `flock` workaround goes away.

## Rationale

- **The api suite runs one file at a time** (`fileParallelism: false`). About 74% of its
  shard time is per-file overhead (measured). With 3 workers on a 4-vCPU runner, the
  expected speed-up is ~2.5× (E; F5 measures it).
- **Every globalSetup runs the full migration chain** (271 SQL plus 41 extras files).
  None clones a template.
- **Fixed database names make worktrees collide.** api and db share one override variable,
  turbo strips 3 of the 4 override variables, and verticals has no override. Agents
  serialise with `flock /home/qazuor/projects/WEBS/.hos1352-integration.lock`.
- **service-core already runs 3 workers on ONE database.** It serialises sweeps with
  advisory locks (`sweep-serial-setup.ts`). Advisory locks are per database, so
  per-worker databases make most of that locking unnecessary. It must be re-evaluated,
  not just removed.

## Scope: files to touch

- New package `packages/test-db` (`@repo/test-db`, private, test-only; per OQ-8), with
  tests.
- The integration globalSetups:
  - `apps/api/test/integration/global-setup.ts`
  - `packages/db/test/integration/global-setup.ts`
  - `packages/service-core/test/integration/services/global-setup.ts`
  - `packages/seed/test/integration/global-setup.ts`
  - `packages/verticals/test/integration/global-setup.ts`

  Paths verified with `fd global-setup apps packages` on 2026-12-06.
- The integration configs, which gain a first setupFile and `maxWorkers` via the helper.
- `apps/api/test/e2e/setup/test-database.ts`: reads the per-worker URL.
- Redis users:
  - `apps/api/test/integration/utils/mp-cooldown.redis.test.ts`
  - `listing-photos/over-cap-public.integration.test.ts`
  - `whatsapp/whatsapp-flow.fixtures.ts`
- `packages/service-core/test/integration/sweep-serial-setup.ts`.
- `turbo.json` (`HOSPEDA_TEST_DB_PREFIX` passthrough, already added in T-0.3).
- `.github/workflows/ci.yml`: one template step per leg; `max_connections` if needed.
- `docs/guides/test-performance.md`, `docs/guides/worktree-dev-environments.md`.

## Design

### `@repo/test-db` API (T-5.1)

All functions follow the RO-RO pattern, validate their input with Zod, and are covered
by unit tests that use a fake `pg` client.

```ts
/** Computes the migration hash that keys the template. */
export function computeMigrationHash(input: { readonly migrationsDir: string }): { readonly hash8: string };

/** Ensures `hospeda_it_tpl_<hash8>` exists; creates it under a cluster-wide advisory lock. */
export async function ensureTemplate(input: {
    readonly adminUrl: string;           // URL to the `postgres` maintenance DB
    readonly migrationsDir: string;
    readonly runMigrations: (dbUrl: string) => Promise<void>; // suite-provided (drizzle-kit migrate + extras)
}): Promise<{ readonly templateName: string; readonly created: boolean }>;

/** Clones the template into this worker's DB and returns its URL. Idempotent per name. */
export async function cloneWorkerDb(input: {
    readonly adminUrl: string;
    readonly templateName: string;
    readonly suite: 'api' | 'db' | 'sc' | 'seed' | 'vert';
    readonly runId: string;               // from HOSPEDA_TEST_RUN_ID
    readonly poolId: number;              // VITEST_POOL_ID
}): Promise<{ readonly dbName: string; readonly url: string }>;

/** Drops this run's worker DBs; then drops stale `hospeda_it_*` DBs (not templates) older than 6 h with no connections. */
export async function sweepWorkerDbs(input: {
    readonly adminUrl: string;
    readonly runId?: string;
    readonly staleHours?: number;
}): Promise<{ readonly dropped: readonly string[] }>;

/** Rewrites a Redis URL to logical DB `poolId` (1..15). */
export function workerRedisUrl(input: { readonly baseUrl: string; readonly poolId: number }): { readonly url: string };
```

Rules:

- **Template locking.** Creation takes `pg_advisory_lock(hashtext('hospeda_it_tpl'))` on
  the maintenance DB. Under the lock, it re-checks whether the template exists, then:
  1. creates `<name>__building`;
  2. runs the migrations;
  3. renames it to the final name.

  A crashed build leaves only a `__building` DB, which the next run drops.
- **Cloning.** `CREATE DATABASE … TEMPLATE …` fails while the template has connections.
  The template is never connected to after it is built, and `ensureTemplate` closes its
  client before returning.
- **Names** follow spec section 7.3 and are validated against `^[a-z_][a-z0-9_]{0,62}$`.
- **Templates are never dropped automatically.** A `pnpm test:db:prune-templates` script
  keeps the 3 newest.

### Wiring per suite (T-5.2: all suites switch to the template, still serial)

- **globalSetup** calls `ensureTemplate`, sets `HOSPEDA_TEST_RUN_ID`, and **no longer
  drops a fixed-name DB**.
- **A new first setupFile**, `@repo/test-db/vitest-worker-setup`, runs before `env-setup.ts`
  in the api suite:
  - it calls `cloneWorkerDb`;
  - it sets `HOSPEDA_DATABASE_URL` and `HOSPEDA_TEST_DATABASE_URL` (the api safety
    mechanism) and the suite-specific variable;
  - it sets `HOSPEDA_TEST_REDIS_URL` through `workerRedisUrl`.
- **Teardown** calls `sweepWorkerDbs({ runId })`.
- **Back-compat.** The legacy override variables (`HOSPEDA_TEST_DATABASE_NAME`,
  `HOSPEDA_SERVICE_TEST_DB_NAME`, `HOSPEDA_SEED_INTEGRATION_DB_NAME`) still work. When one
  is set, it pins the worker DB name, which is valid only with 1 worker. With more than
  one worker, the setup throws. Document the deprecation.
- **This PR alone fixes the cross-worktree collisions**, because the names are now
  namespaced. Remove the `flock` advice wherever docs or memory carry it.
- **seed tests create their own TEMPLATE databases.** Namespace those with the same
  `<wt6>_<run4>` suffix, so two worktrees do not collide inside seed tests.

### Turning on workers (T-5.3 to T-5.6, one suite per PR)

For each suite:

1. Replace `fileParallelism: false` with `maxWorkers: resolveTestWorkers({ ci: 3, local: 2, … }).workers`.
2. Lower `execArgv` `--max-old-space-size` from 8192 to 4096 (api), because 3 × 8 GB
   would exceed the runner's 16 GB.
3. Run flake-hunt with `repeat=10` and `with_postgres=true`, and require 0 failures.
4. Fix the shared-state leaks found: module singletons, fire-and-forget handlers (F2
   patterns), or global Redis keys.

Suite order: verticals (smallest) → db → seed → api → service-core.

- **service-core (T-5.6).** It already has 3 workers. Move it to per-worker DBs, then
  re-evaluate `sweep-serial-setup.ts`:
  - locks that only protected against other workers in the same DB can go;
  - locks that protect a genuinely global resource stay, with a comment.

  Remove `HOSPEDA_SERVICE_TEST_RANK_DIR` if it existed only to order workers on the
  shared DB.

### CI (T-5.7)

- **Each integration leg runs `ensureTemplate` once** in a step before vitest, so that
  workers never race the build:
  `pnpm --filter @repo/test-db exec tsx src/cli.ts ensure-template`.
- **Connections.** Postgres `max_connections` defaults to 100. 3 workers × pool size plus
  overhead must stay under it. Set the pool size per worker explicitly (`max: 5`) in the
  test harness. If needed, add `ALTER SYSTEM SET max_connections = 200` to the tuning step.
- **Memory.** Record the runner's peak RSS from `/proc/meminfo` sampling, as a step that
  runs `free -m` every 10 s in the background and uploads the log.

### Local resource ACs

- **Local cap:** 2 workers per suite and `pnpm test:integration` at concurrency 2, so at
  most 4 workers and 4 worker DBs.
- **S4** (`pnpm --filter @repo/verticals test:integration`), measured with
  `measure-test-rss.sh`, before and after. It is run twice concurrently, from two
  worktrees.

## Acceptance criteria

- **AC-F5-1.** `@repo/test-db` has unit tests for naming, hash stability, the locking
  sequence (fake client), the sweep filter (never matches `hospeda_it_tpl_*` or
  non-`hospeda_it_` names), and the Redis URL rewrite. A mutation in the sweep filter
  fails a test.
- **AC-F5-2.** After T-5.2, two worktrees can run `pnpm --filter @repo/verticals test:integration`
  at the same time and both pass. Their logs show different DB names and the same
  template name. No `flock` is needed.
- **AC-F5-3.** The second run on an unchanged migration set reports `template reused`,
  and its globalSetup takes ≤ 5 s (it was ~20-60 s for migrations).
- **AC-F5-4.** Each suite runs with `maxWorkers` from the helper (CI 3, local 2), with 0
  failures in 10 flake-hunt repetitions before its PR merges.
- **AC-F5-5.** The slowest api integration leg median is ≤ 480 s (G-5), or the measured
  number is handed to F9 for the shard decision.
- **AC-F5-6.** S4 locally: at most 3 **vitest** processes at the peak (the vitest main
  process plus 2 fork workers), and peak summed RSS of a warm run ≤ the serial S4
  baseline × (1 + 0.5 per worker added). Record it. *Amended in T-5.8 with the owner's
  approval, see "AC-F5-6 amendment" below.*
- **AC-F5-7.** After a full local run, `SELECT datname FROM pg_database WHERE datname LIKE 'hospeda_it_%' AND datname NOT LIKE 'hospeda_it_tpl_%'`
  returns no rows for that run id.
- **AC-F5-8.** The guide documents the naming, the template reuse, how to prune templates,
  and that `flock` is no longer needed.

## Risks and mitigations

- **R-F5-1. Shared-state leaks surface as new flakes.**
  - Mitigation: one suite per PR, flake-hunt gate, and a one-line rollback to 1 worker.
- **R-F5-2. Stale DBs fill the disk on the owner's machine.**
  - Mitigation: teardown drop, a stale sweep at every globalSetup, and the prune script.
- **R-F5-3. A migration hash collision or a wrong hash input** reuses a stale template.
  - Mitigation: the hash covers every file under migrations, plus extras and the journal.
    The hash test asserts that changing any one file changes it.
- **R-F5-4. Runner OOM with 3 workers.**
  - Mitigation: execArgv 4096 and the memory log. Fall back to 2 workers.

## Rollback

Set `maxWorkers` back to 1 (`fileParallelism: false`) per suite. The template path can be
kept, because it is faster even when serial.

## Local-resource impact

Bounded by the caps above. Fewer migrations runs, which is less CPU. The new disk usage is
templates, a few hundred MB each, pruned to 3.

## Staging-mergeability

T-5.1 and T-5.2 are inert until a suite opts in. Each suite flip is its own PR.

## PR plan

1. `[HOS-<F5>] feat(test-db): add the template and per-worker integration database harness` (T-5.1, #5187)
2. `[HOS-<F5>] test: build integration databases from a shared template, namespaced per worktree` (T-5.2, #5188)
3. `[HOS-<F5>] test(verticals): run integration with parallel workers` (T-5.3, #5191)
4. `[HOS-<F5>] test(db,seed): run integration with parallel workers` (T-5.4, #5192)
5. `[HOS-<F5>] test(api): run integration with parallel workers` (T-5.5, #5194)
6. `[HOS-<F5>] test(service-core): per-worker databases and fewer sweep locks` (T-5.6, #5195)
7. `[HOS-<F5>] ci(integration): build the template once per leg and log memory` (T-5.7, #5197)
8. `[HOS-<F5>] docs(test): document per-worker integration databases` (T-5.8). The last PR carries `Closes HOS-<F5>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-5.1 | `@repo/test-db` package + unit tests | L | T-0.3 |
| T-5.2 | All globalSetups use the template; namespaced names; back-compat | L | T-5.1 |
| T-5.3 | verticals parallel | S | T-5.2, T-2.9 |
| T-5.4 | db + seed parallel (seed's own TEMPLATE DBs namespaced) | M | T-5.2 |
| T-5.5 | api parallel (execArgv 4096, Redis per worker) | L | T-5.2 |
| T-5.6 | service-core per-worker DB + sweep-lock review | M | T-5.2 |
| T-5.7 | CI template step, connections, memory log | S | T-5.3 |
| T-5.8 | Guide + local measurements (S4, two worktrees) | S | T-5.3 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-5.1 | `pnpm --filter @repo/test-db exec vitest run` (a small new package) |
| T-5.2 | `pnpm --filter @repo/verticals test:integration`, run twice concurrently from two worktrees |
| T-5.3-5.6 | flake-hunt `with_postgres=true repeat=10` per suite; locally only one file, with `--config <integration config>` |
| T-5.8 | `scripts/measure-test-rss.sh pnpm --filter @repo/verticals test:integration` |

**Definition of done for every task:** its AC rows are met and the measurements are posted.

## Measurements (fill during implementation)

| Suite | Leg median before | After | Workers | Peak runner MB |
|---|---|---|---|---|
| api (slowest shard) | 1550 s (G-5); 1488 s after F3 | jobs 7.4 / 8.5 / 10.9 / 11.0 min (PR #5195 run); vitest 447 / 439 / 576 / 568 s (run 49060892975); flake-hunt medians 400-446 s | CI 3, local 2 | ~5300 of 16000 |
| db+seed+verticals (packages leg) | not reliable (F3's 96 s includes turbo cache hits) | job 5.2 min (PR #5195 run); vitest 447 s (run 49060892975) | CI 3, local 2 | ~7900 of 16000 |
| service-core | 597 s after F3 | vitest 455 / 509 s (run 49060892975) | CI 3, local 2 | not reported separately |
| S4 local peak procs / RSS | serial: 7 session procs, 2 vitest procs / 984.5 MB, 103.6 s | 2 workers: 7-8 session procs, 3 vitest procs / 1359-1367 MB warm, 1838-1859 MB cold, 54.7-65.8 s | local 2 | n/a |

Run 49060892975 is the T-5.7 dispatch (#5197). Postgres peak connections over its legs
were 4-18, far under `max_connections = 100`.

Local suite times, 1 → 2 workers (full integration suite of each package, measured in
T-5.3 and T-5.4): verticals 139 → 57 s, db 629 → 315 s, seed 366 → 214 s.

### S4 local runs (T-5.8, 2026-12-13)

Machine load average 2.3-3.3 before each run. Every run reported 40 files and 200 tests
passed, logged `template reused: hospeda_it_tpl_c914092c` in 25-30 ms (AC-F5-3), and its
teardown dropped its own worker databases. "Session procs" is `measure-test-rss.sh`'s
`peak_procs`; "vitest procs" counts the processes whose command line is vitest's (main
plus fork workers), sampled every 0.5 s.

| Run | Wall | vitest duration | Peak summed RSS | `time` max RSS | Session procs | vitest procs | Worker DBs |
|---|---|---|---|---|---|---|---|
| Serial (`HOSPEDA_TEST_MAX_WORKERS=1`), warm | 103.6 s | 102.1 s | 984.5 MB | 513.8 MB | 7 | 2 | `hospeda_it_vert_fd8475_s2tm_w1` |
| 2 workers, alone, cold (first run in the worktree) | 64.1 s | 57.3 s | 1859.4 MB | 934.4 MB | 8 | not sampled | `…_fd8475_7cf1_w1`, `_w2` |
| 2 workers, alone, warm | 54.7 s | 52.5 s | 1366.9 MB | 461.4 MB | 8 | 3 | `…_fd8475_6pqj_w1`, `_w2` |
| Concurrent, worktree A (warm) | 59.0 s | 55.8 s | 1359.4 MB | 461.4 MB | 7 | 3 | `…_fd8475_rl8p_w1`, `_w2` |
| Concurrent, worktree B (fresh, cold) | 65.8 s | 59.5 s | 1838.5 MB | 920.8 MB | 7 | 3 | `…_24cef7_1x6q_w1`, `_w2` |

- **AC-F5-2.** The two concurrent runs overlapped for ~55 s. Both passed, with different
  worktree hashes (`fd8475`, `24cef7`) and the same template. No `flock`.
- **AC-F5-7.** Afterwards `pg_database` held only `hospeda_it_tpl_c914092c` under
  `hospeda_it_%`.
- **Cold vs warm.** The cold runs differ in the vitest main process (`time` max RSS
  ~930 MB against ~460 MB), which transforms the sources while vite's cache is empty.

### AC-F5-6 amendment (T-5.8)

The original wording was "peak processes ≤ 3 (2 workers plus main) and peak RSS sum ≤ the
T-0.9 baseline + 10% per worker added". Two parts of it could not be measured as written:

- **Process count.** `measure-test-rss.sh` counts every process of the session
  (`/usr/bin/time`, two `pnpm`, `sh`, esbuild, vitest), so even the serial run peaks at 7.
  The amended clause counts vitest processes only: 3 at the peak with 2 workers. **Met.**
- **Baseline.** T-0.9 measured S1-S3 only; S4 starts in F5. The amended baseline is a
  serial S4 run (`HOSPEDA_TEST_MAX_WORKERS=1`) on the same machine and day.

- **RSS limit.** The original "+10% per worker added" was unreachable by construction:
  the suite uses the forks pool, so each added worker is a whole node process (~380 MB
  here), and "+10% per worker" assumes workers share memory. With 1 worker added it
  allowed 984.5 × 1.10 = 1083 MB; the warm 2-worker runs peak at 1359-1367 MB
  (+38-39%). The owner approved (2026-12-13) the amended clause: **peak summed RSS of a
  warm run ≤ the serial S4 baseline × (1 + 0.5 per worker added)**, i.e. ≤ 1477 MB with
  2 workers. The warm runs meet it (×1.39). **Met.**

Cold runs (the first run in a fresh worktree, empty vite transform cache) peak at
1838-1859 MB (×1.87-1.89), driven by the vitest main process (~930 MB vs ~460 MB warm).
They are outside the clause by definition and recorded for reference. Against T-5.3's
serial run (1547 MB, PR #5191) even the warm runs would pass, which shows how noisy a
single serial number is: compare warm runs on the same machine and day.

### AC status at the close of F5

| AC | Status | Evidence |
|---|---|---|
| AC-F5-1 | Met | #5187: 149 unit tests, ~50 mutations killed (sweep anchors, every hash input); #5188: 221 tests, 22 more mutations killed |
| AC-F5-2 | Met | #5188, and the concurrent S4 runs above |
| AC-F5-3 | Met | `template reused` in 25-30 ms (globalSetup), runs above |
| AC-F5-4 | Met | flake-hunt `repeat=10`, 3 workers, `with_postgres=true`, 0 failures: #5191 (verticals), #5192 (db, seed), #5194 (api), #5195 (service-core) |
| AC-F5-5 | Handed to F9 | slowest api leg vitest 576 s, flake-hunt medians 400-446 s; F9 T-9.3 decides the shard count |
| AC-F5-6 | Met (amended, owner-approved) | 3 vitest processes; warm RSS ×1.39 ≤ ×1.5, see the amendment above |
| AC-F5-7 | Met | only the template remained after the S4 runs |
| AC-F5-8 | Met | `docs/guides/test-performance.md` "Integration databases", `packages/test-db/README.md` |

### Known follow-ups (not done in F5)

- `packages/seed/mappings/id-mappings.json` is written by every seed run (the path is
  relative to the cwd), so seed integration workers can write it at the same time.
- About 15 api integration files run crons over the whole worker database without
  cleaning it first. Rows an earlier file of the same worker left can change their
  result. They passed 40 of 40 flake hunts, but the risk depends on file order.
- Redis isolation is per worker, not per worktree: two worktrees' worker 1 share logical
  DB 1. Only tests that prefix their keys with the run id are safe across worktrees.

## Deletion ledger

F5 deletes no tests. If it removes sweep locks, list them here with their reason.
