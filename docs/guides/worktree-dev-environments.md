# Worktree Dev Environments (one-command up/down)

> Bring up the full Hospeda stack (api + admin + web) for a git worktree with a
> single command — isolated ports, isolated database, test users ready — and tear
> it down just as easily. Designed to be driven by hand or by an agent.

This lets you run **several worktrees in parallel** (e.g. one per feature/spec)
without port or database collisions. Each worktree gets its own free ports and its
own `worktree_*` database inside the shared Postgres container.

## TL;DR

```bash
# from the main repo — create a worktree (manual args, see note below)
bash ~/.claude/skills/worktree/scripts/wt-create.sh feat my-feature

# from INSIDE the worktree — bring everything up
hops servers-up         # or: bash ~/.claude/skills/worktree/scripts/wt-up.sh

# ...work, test in the browser at the printed URLs...

# from INSIDE the worktree — stop the servers (DB + worktree kept; servers-up restarts instantly)
hops servers-down       # or: bash ~/.claude/skills/worktree/scripts/wt-down.sh

# when fully done — tear EVERYTHING down (servers + DB + worktree + branch)
hops wt-clean           # or: bash ~/.claude/skills/worktree/scripts/wt-remove.sh
```

## Two pairs of commands

The lifecycle splits into two symmetric axes — don't conflate them:

- **`create` ⇄ `remove`** — the worktree itself (created ⇄ destroyed).
- **`up` ⇄ `down`** — just the servers (running ⇄ stopped). The DB and worktree
  survive a `down`, so `up` after `down` is instant (no re-provisioning).

## Where this lives

The orchestrator scripts (`wt-up.sh`, `wt-down.sh`, `wt-db.sh`, `wt-remove.sh`, …)
live in this repo under **`scripts/worktree/`**, driven by
`.claude/project.config.json`. That copy is the single source of truth:

- `hops servers-up`, `servers-down`, `wt-clean` and `start-issue` run it directly.
- The global worktree skill (`~/.claude/skills/worktree/scripts/`) **delegates** to
  it. When a skill script runs inside this repo, it execs the same-named script
  from `scripts/worktree/` with the same arguments and prints
  `[worktree skill] delegating to the project copy: <path>` on stderr. The
  `bash ~/.claude/skills/worktree/scripts/…` commands in this guide keep working.

So **fix worktree scripts here, by PR**. Editing the skill copy changes nothing
for this repo. A command run from the main clone uses the main clone's checkout
of `scripts/worktree/`, so keep that checkout current.

### Keeping the shared checkouts current

`hops update` brings two checkouts to `origin/staging`: `hospeda-staging`, where
`hops` runs from, and the main clone. Install the hourly timer once per machine:

```bash
hops update --install-timer               # systemd user timer; --remove-timer undoes it
hops update --dry-run                     # what it would do now, and why not
journalctl --user -u hospeda-update -n 50 # what the last runs did
```

The main clone only ever moves forward, and only when nobody can lose work: it
must be on a detached HEAD or on `staging`, with no uncommitted changes, no commits
of its own, no git operation half done, and no test, build, server or install
running from it. Otherwise it stays put, the reason is logged, and the next run
tries again. Untracked and ignored files are never overwritten.

Only its **code** is updated. When `pnpm-lock.yaml` changes, the output says so;
run `CI=true pnpm install` there before running tests or builds from it.

## Commands

| Command | What it does |
|---------|--------------|
| `hops servers-up` | Idempotent bring-up. Discovers free ports → builds shared packages → ensures the DB is ready → rewrites env → starts the 3 servers → waits for health → prints the URLs + test logins. |
| `hops servers-down` | Stops the servers **only**. The DB and the worktree are preserved, so `servers-up` restarts instantly with no re-provisioning. |
| `hops wt-clean` | Interactive teardown. Tears **everything** down for the worktrees you pick: stops servers, drops the DB, removes the worktree, and deletes the branch. Works from inside a worktree (it cd's to the main repo for the git removal — see [Removing](#removing-a-worktree)). |
| `wt-create.sh <type> <slug>` | Creating a worktree takes arguments, so it is run directly (see below). `hops start-issue HOS-N` wraps it for a Linear issue. |

Run `wt-up` / `wt-down` / `wt-remove` from **inside** the worktree directory.

### Creating a worktree

`wt:create` needs two arguments the CLI cannot forward, so call the script directly
from the main repo:

```bash
bash ~/.claude/skills/worktree/scripts/wt-create.sh <type> <slug>
# e.g.
bash ~/.claude/skills/worktree/scripts/wt-create.sh feat amenities-chips
```

It creates the worktree (branch cut from `staging`), copies the gitignored env
files, installs dependencies, and builds shared packages. The database is **not**
created here — `wt:up` provisions it on demand, so worktrees that never run the app
stay cheap. If `hospeda_template` is stale or missing it prints a warning and
continues: `wt:up` brings the new database up to date (see [Auto-heal](#auto-heal)).

## How `wt:up` works

1. **Free ports** — scans ports held by other worktrees (via their state files) and
   by listening processes, then picks a free block. Default ports (3000/3001/4321)
   are never reused.
2. **Build** — `turbo run build --filter='./packages/*'` (shared packages only; the
   apps run in watch mode and don't need a production build). Turbo-cached, so it's
   cheap when nothing changed. A build failure aborts before touching the DB. It runs
   before the DB step because the seed imports the compiled packages.
3. **DB ensure-ready** — verifies the worktree DB **against Postgres** (never trusts
   stale state). See [Database per worktree](#database-per-worktree) for the
   auto-heal behavior.
4. **Env rewrite** — writes the chosen ports and all derived URLs (CORS, auth, API,
   site) into the three `.env.local` files.
5. **Feature env** — applies `.claude/worktree-extra-env.json` if present (see
   [Per-worktree feature env vars](#per-worktree-feature-env-vars)).
6. **Start servers** — launches api/admin/web as process groups, recording pids.
7. **Health wait** — polls each server until ready (HTTP `/health` for the api, TCP
   for admin/web) or a 60s timeout.

`wt:up` is **idempotent**: if all three servers are already alive *and serving*, it
prints the current URLs and exits without touching anything.

## Database per worktree

- **One shared Postgres container** (`hospeda2-postgres`, port 5436 — the name
  comes from `${COMPOSE_PROJECT_NAME}-postgres` in `docker-compose.yml`, and the
  tooling reads it from `database.container` in `.qz/project.json`; keep both in
  sync if the compose project is ever renamed). Each worktree
  gets its own database `worktree_<slug>` inside it — no extra containers.
- **Naming** derives from the worktree **path** (stable across branch switches): a
  spec number becomes `worktree_spec_197`; otherwise the sanitized directory name.
- **Provisioning** uses the `hospeda_template` template DB for an instant
  `createdb --template`, so a new worktree DB comes up fully seeded in milliseconds.
- **Integration tests are separate** from that dev DB and no longer collide across
  worktrees (HOS-2799 F5): each run clones its own `hospeda_it_*` worker databases from
  a migration-hash template (`hospeda_it_tpl_<hash8>`, not `hospeda_template`), with the
  worktree hash in the name, so no `flock` is needed. In a fresh worktree, build
  `@repo/test-db` before the first integration run
  (`CI=true pnpm turbo build --filter=@repo/test-db`). Details:
  [test-performance.md, "Integration databases"](./test-performance.md#integration-databases-hos-2799-f5).

### Auto-heal

`wt:up` guarantees a working DB, or fails. You never provision a worktree DB by hand:

- **Missing** — the database does not exist: it is cloned from the template, and the
  clone is compared with this checkout (schema, migrations and seed sources).
  - **Current template**: the clone is used as is.
  - **Stale template**: the pending migrations, extras and seed data-migrations run on
    the clone, in the same order as staging and production.
  - **Template that cannot be upgraded** (it has migrations this checkout does not
    know, one was skipped, or a pending step fails on it): the new clone is dropped and the database is built from
    empty, which takes longer. A missing template takes the same path.
  - **Building from empty failed**: `wt:up` exits with an error and the next run starts that
    database over. A database that was already in use is never dropped.
- **Empty** (no schema): full provisioning runs — migrations, drizzle extras, base
  seed, and test users.
- **Schema-stale** — an existing worktree DB that predates newer tables, columns, or
  extras objects because its checkout moved forward
  (trigger/matview/CHECK constraint). This is detected via a content **fingerprint**
  (HOS-68): `database.schemaFingerprintPaths` in `.qz/project.json` lists the
  repo-relative paths that define the schema (Drizzle schema source + migrations). A
  hash of those files is compared against the value recorded the last time this DB was healed — any change (new table, new column, new extras file)
  triggers a heal; an unchanged fingerprint is a no-op, no Postgres round-trip needed.
  A configurable **sentinel-table** check (`database.schemaSentinelTables`, e.g.
  `venues`, `experiences`) runs as an additional safety net whenever the
  fingerprint reports current, in case the fingerprint has a bug or a misconfigured
  path. Either signal runs `db:migrate` + drizzle extras. It does **not** reseed or run
  seed data-migrations, so existing rows are preserved and
  newly created tables come up **empty** (populating them is the template's job, see
  [Refreshing the dev DB & template](#refreshing-the-dev-db--template)).

> Keep `schemaSentinelTables` pointed at a couple of the **most recently added** tables
> as a backstop — the fingerprint is the primary signal and needs no manual upkeep when
> a spec ships a new table/column/extras file.

### One-time template bootstrap

The shared `hospeda_template` is **not** created automatically. Build it once from
your dev DB (`hospeda_dev`) so every worktree clones it instantly:

```bash
bash ~/.claude/skills/worktree/scripts/wt-db.sh build-template
```

Until the template exists, `wt:up` on a fresh worktree builds the database from empty
(migrate + seed) instead of the instant template clone.

### Refreshing the dev DB & template

The template is a **snapshot** — it only carries the schema and data that existed when
it was built. When a merged spec ships **schema changes** (new tables, new extras) or
example data you want every fresh worktree to inherit, refresh the source DB and rebuild
the template. Two commands, in order:

```bash
# 1. Rebuild hospeda_dev to the CURRENT schema + seed.
#    DESTRUCTIVE: runs `docker compose down -v`, which DELETES the Postgres volume —
#    hospeda_dev, hospeda_template, and every worktree_* DB in the container — and
#    re-creates it from scratch. Any local data not reproduced by the seed is lost.
#    Only run it when you are fine wiping local data.
pnpm db:fresh-dev

# 2. Rebuild the shared template from the freshly migrated hospeda_dev.
bash ~/.claude/skills/worktree/scripts/wt-db.sh build-template
```

After this, new worktrees clone a current, fully-seeded template and need no heal.
Existing worktrees lost their DB in step 1, but the next `wt:up` re-creates each one
from the refreshed template.

To replace only the template, without touching any other database, build a candidate and
promote it. Run it from a worktree cut from the latest `staging`, with dependencies
installed and packages built:

```bash
hops db-update-template build-candidate hospeda_template_candidate_<suffix>
hops db-update-template promote hospeda_template_candidate_<suffix> --confirm
```

`build-candidate` refuses to run (exit 2, no database touched) when the name does not
follow that format, when the schema or seed sources differ from `origin/staging`, or
when the seed CLI does not load. If the build itself fails (exit 1), the full output is
in `.qz/wt-logs/template-<candidate>.log` of the **main clone**, and the database carries
a comment with the failed step and that path (`\l+` in `psql` shows it).

**Cadence.** Nothing refreshes the template automatically, and a stale one never blocks
you: `wt:up` upgrades each fresh clone. Refresh it when the first `wt:up` gets slow, or
when you want new **demo data** in fresh worktrees: demo rows added without a seed
data-migration only arrive through a rebuilt template.

**Recreating one database.** `hops db-fresh` drops the database of the current checkout
(`hospeda_dev` in the main clone) and clones the template again. With a stale template it
also builds the packages and applies what is missing, like the first `wt:up`. If the build
fails, the database is left untouched; if a later step fails, the command exits non-zero
and names the database.

**What a fresh worktree contains.** After a refresh + `wt:up`, the worktree DB clones the
current template (sentinel OK, no heal) with the venue and experience example data seeded: at last
check 6 venue listings, 5 experience listings, 3 venue and experience owners, plus the dev test
users. Verify with `psql -d worktree_<slug> -c 'SELECT count(*) FROM venues'` and
`… FROM experiences` — both must be `> 0`.

## Test users

After `wt:up`, the worktree DB has the 16 dev test users, including the owners of the example complex, hotel and hostel.
Log in with `<slug>@local.test` / `Password123!`. The full matrix is in
[`packages/seed/CLAUDE.md`](../../packages/seed/CLAUDE.md). `wt:up` ensures they
exist (counts first, seeds only if missing).

## Per-worktree feature env vars

To set extra env vars for a feature branch (e.g. a feature flag), create
`.claude/worktree-extra-env.json` in the worktree, keyed by env-file path:

```json
{
  "apps/api/.env.local": { "HOSPEDA_MY_FLAG": "true" },
  "apps/web/.env.local":  { "PUBLIC_MY_FLAG": "true" }
}
```

`wt:up` applies it after the port rewrite. Values support the `{api}` / `{admin}` /
`{web}` port placeholders. This file is **versioned** — do not put secrets in it. See
`.claude/worktree-extra-env.json.example`.

## Stopping vs removing

There are two levels of teardown — pick by intent:

- **`wt:down`** (from inside the worktree) — stops the servers and frees the ports.
  The DB and the worktree stay. Use this between work sessions: `wt:up` brings it
  back instantly.

## Removing a worktree

**`wt:remove`** is the full teardown — the opposite of `wt:create`. It stops the
servers, drops the DB, removes the worktree, and deletes the local branch (add
`--remote` to delete the remote branch too).

It works from **inside** the worktree: it does the parts it can (stop servers, drop
DB), then cd's to the main repo to run `git worktree remove` (git can't self-remove
the worktree your shell sits in). Because a child process can't change your shell's
directory, your terminal is left in a now-deleted folder — `wt:remove` prints a
`cd <main-repo>` reminder. You can also run it from the main repo with an explicit
path: `wt-remove.sh <worktree-path>`.

**Safety (without `--force`):**

- Uncommitted changes in the worktree → it **aborts before touching anything**.
- An unmerged branch → `git branch -d` refuses, so the branch survives (committed
  work is never lost). Re-run with `--force` to discard and `-D` the branch.

## Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| api shows `TIMEOUT` in the health wait | Usually the DB is empty or missing. Re-run `wt:up` — `ensure-ready` auto-heals it. Check `.claude/wt-logs/api.log`. |
| First `wt:up` is slow and says `template is stale` or `does not exist` | Expected: the new DB is being brought up to date. [Refresh the template](#refreshing-the-dev-db--template) to make it instant again. |
| `wt:up` says `already up` but a server is broken | The idempotency check passed (pid alive + serving). If a server is misbehaving, run `wt:down` then `wt:up`. |
| Wrong DB name after switching branches | DB name is path-based now, so this should not happen. If a worktree has a stale DB recorded in its state, `wt:remove` (or a manual `dropdb`) clears it and the next `wt:up` provisions the correct `worktree_spec_<NNN>` name. |

## See Also

- [Git Branch Workflow](../../.claude/docs/git-branch-workflow.md) — the branch/PR
  flow these worktrees plug into (cut from `staging`, PR to `staging`).
- [Local Development Setup](local-development-setup.md) — base single-checkout dev
  environment (Docker, DB commands, seeding).
- [`packages/seed/CLAUDE.md`](../../packages/seed/CLAUDE.md) — test users matrix.
