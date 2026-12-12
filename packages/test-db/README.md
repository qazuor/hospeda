# @repo/test-db

Test-only harness for the integration suites (HOS-2799 F5): one **template**
database per migration hash, and one database **cloned from it per vitest
worker**. A devDependency wherever it appears; never imported by production code.

## Names (spec HOS-2799 section 7.3)

| Kind | Name |
|---|---|
| Template | `hospeda_it_tpl_<hash8>` |
| Template being built | `hospeda_it_tpl_<hash8>__building` |
| Worker DB | `hospeda_it_<api\|db\|sc\|seed\|vert>_<wt6>_<run4>_w<poolId>` |

- `<hash8>`: `computeMigrationHash`, sha256 over every `*.sql`, `meta/_journal.json`
  and `extras/**` under `packages/db/src/migrations` (path + content, sorted), plus
  the recipe: `TEMPLATE_RECIPE_VERSION`, the extension list and the content of
  `packages/db/scripts/apply-postgres-extras.mjs` and `packages/db/drizzle.config.ts`. Bump `TEMPLATE_RECIPE_VERSION`
  when the recipe changes in a way those files do not show.
- `<wt6>_<run4>`: the run id (`createRunId`), sha1 of the worktree root + 4 random
  base36 characters. **Generate a fresh one for every run**: the run id scopes the
  teardown drop, and a reused one makes runs share and drop each other's DBs.
- `HOSPEDA_TEST_DB_PREFIX` replaces `hospeda_it`.
- Every name is checked against `^[a-z_][a-z0-9_]{0,62}$` before it reaches SQL.

## API

Every function connects to the maintenance DB `postgres` of the cluster named by
`adminUrl`, whatever database the URL itself names: advisory locks are scoped per
database, so this is what makes every caller share one lock.

| Function | Does |
|---|---|
| `ensureTemplate` | Reuses the template, or builds it under `pg_advisory_lock(hashtext('hospeda_it_tpl'))`: re-check, drop leftover `__building`, create `<name>__building`, run the recipe, `ALLOW_CONNECTIONS false`, terminate leftover sessions, marker, `IS_TEMPLATE true`, rename. Always closes its client. |
| `cloneWorkerDb` | `CREATE DATABASE <worker> TEMPLATE <template>` and writes the marker (with the template name). Reuses an existing worker DB from the same template; throws for one from another template (a reused run id); re-clones one without a marker (a crashed clone). |
| `sweepWorkerDbs` | Drops this run's worker DBs (optionally one `suite`'s, `WITH (FORCE)`), then other runs' worker DBs whose marker is older than `staleHours` (default 6, minimum 1) and that have no connections. Never a template. Tries every DB and throws one `AggregateError` at the end. |
| `pruneTemplates` | Keeps the N newest marked templates (default 3). The only path that drops a template. |
| `workerRedisUrl` | Rewrites a Redis URL to logical DB `poolId` (1..15). |
| `createDbPackageMigrator` | The recipe: extensions, `drizzle-kit migrate` from `packages/db`, then the extras. Every step is fatal. The URL goes in `HOSPEDA_DATABASE_URL`, never in argv. |

`ensureTemplate` runs `createDbPackageMigrator` for the `packages/db` that owns
`migrationsDir`. Its `runMigrations` input is a **test seam only**: a suite must
never pass its own, because the template name promises this recipe.

### How the age of a database is known

`cloneWorkerDb` and `ensureTemplate` write `COMMENT ON DATABASE … IS
'hospeda-test-db created_at=<ISO>[ template=<name>]'`, read back with
`shobj_description`. The time comes from the server (`SELECT now()`), and the
sweep compares against the server clock too. Postgres keeps no creation time for
a database, and reading file timestamps needs superuser. A database without that
marker (a foreign one, or a clone that crashed before the comment was written) is
**never** treated as stale; the run that made it still drops it by run id.

### Why the template refuses connections

`CREATE DATABASE … TEMPLATE` fails while anyone is connected to the source.
Closing it with `ALLOW_CONNECTIONS false` before evicting sessions stops a leaked
pool from reconnecting before the rename, and makes "never connected to after the
build" a property of the database instead of a convention.

## CLI

```bash
pnpm --filter @repo/test-db exec tsx src/cli.ts ensure-template   # CI, once per leg
pnpm --filter @repo/test-db exec tsx src/cli.ts sweep [--run-id=<id>] [--suite=<s>] [--stale-hours=6]
pnpm test:db:prune-templates                                      # keeps the 3 newest
```

`--admin-url=<url>` names the cluster; otherwise it is `HOSPEDA_TEST_DATABASE_URL`,
else the local docker default. Either way the maintenance DB `postgres` is used.

## Tests

`pnpm --filter @repo/test-db exec vitest run` runs the unit tests against a fake
cluster (`test/support/fake-pg.ts`, with a blocking per-database advisory lock).
The real-Postgres smoke test is opt-in and only touches `hospeda_it_smoke_*`:

```bash
HOSPEDA_TEST_DB_SMOKE_ADMIN_URL=postgresql://hospeda_user:hospeda_pass@localhost:5436/postgres \
  pnpm --filter @repo/test-db exec vitest run test/real-postgres.smoke.test.ts
```
