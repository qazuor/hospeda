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
- **AC-F5-6.** S4 locally: peak processes ≤ 3 (2 workers plus main) and peak RSS sum ≤
  the T-0.9 baseline + 10% per worker added. Record it.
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

1. `[HOS-<F5>] feat(test-db): add the template and per-worker integration database harness` (T-5.1)
2. `[HOS-<F5>] test: build integration databases from a shared template, namespaced per worktree` (T-5.2)
3. `[HOS-<F5>] test(verticals): run integration with parallel workers` (T-5.3)
4. `[HOS-<F5>] test(db,seed): run integration with parallel workers` (T-5.4)
5. `[HOS-<F5>] test(api): run integration with parallel workers` (T-5.5)
6. `[HOS-<F5>] test(service-core): per-worker databases and fewer sweep locks` (T-5.6)
7. `[HOS-<F5>] ci(integration): build the template once per leg and log memory` (T-5.7)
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
| api (slowest shard) | | | | |
| db+seed+verticals (packages leg) | | | | |
| service-core | | | | |
| S4 local peak procs / RSS | | | | |

## Deletion ledger

F5 deletes no tests. If it removes sweep locks, list them here with their reason.
