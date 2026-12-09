# PostgreSQL Extras Manifest

This document is the single source of truth for all PostgreSQL features in the Hospeda database
that cannot be declared in Drizzle ORM schema files. It covers triggers, trigger functions,
materialized views, GIN indexes, functional unique indexes, and CHECK constraints that are applied
via manual SQL migrations.

For the architectural rationale see
[ADR-017](../../../docs/decisions/ADR-017-postgres-specific-features.md).

All manual migrations live under `packages/db/src/migrations/manual/` and are applied by a single
generic orchestrator. To apply (or re-apply) all of them on a fresh or schema-pushed database run:

```bash
pnpm db:apply-extras
```

This wrapper is also chained automatically into `db:fresh`, `db:fresh-dev`, and `db:reset` — so
most of the time you do not need to invoke it manually.

---

## File index

| # | File | Purpose |
|---|------|---------|
| 0001 | `0001_search_index_materialized_view.sql` | Create `search_index` MV (UNION of 4 entities) |
| 0002 | `0002_search_index_gin_index.sql` | GIN index `idx_search_index_tsv` |
| 0003 | `0003_search_index_entity_unique_index.sql` | UNIQUE index to enable `REFRESH CONCURRENTLY` |
| 0004 | `0004_refresh_search_index_function.sql` | `refresh_search_index()` function |
| 0005 | `0005_set_updated_at_trigger.sql` | Generic `set_updated_at` trigger on all tables with `updated_at` |
| 0006 | `0006_delete_entity_bookmarks_trigger.sql` | Cascade-delete user_bookmarks on 5 entity tables |
| 0014 | `0014_extend_delete_entity_bookmarks_trigger.sql` | Extend `delete_entity_bookmarks` to also fire on soft-delete (AFTER UPDATE) |
| 064 | `064-hos2637-newsletter-schedules.constraints.sql` | Schedule recurrence, locale and segmentation checks, campaign run provenance and single-locale audience check, and legacy partial run/locale index retirement |

Files named `*_down.sql` (e.g. `0005_awesome_wild_child_down.sql`) are rollback scripts and are
skipped by the orchestrator. They are applied only through ad-hoc rollback procedures.

---

## 1. Triggers

### 1.1 `set_updated_at` — automatic `updated_at` timestamp

| Field | Value |
|-------|-------|
| **Function name** | `set_updated_at()` |
| **Trigger name pattern** | `trg_set_updated_at_<table>` |
| **Attached to** | All tables in `public` schema that have an `updated_at` column (dynamic, attached at migration time) |
| **Event** | `BEFORE UPDATE` |
| **Granularity** | `FOR EACH ROW` |
| **Purpose** | Sets `updated_at = NOW()` automatically on every UPDATE, so application code never has to pass a timestamp |
| **Migration file** | `manual/0005_set_updated_at_trigger.sql` |

**Notes:**

- The trigger is attached dynamically via a `DO $$` block that iterates
  `information_schema.columns` at migration execution time. Tables created after this migration is
  first applied will not receive the trigger unless `pnpm db:apply-extras` is re-run.
- The function silently ignores tables that somehow lack an `updated_at` column via an
  `EXCEPTION WHEN undefined_column` handler.

**Tables with this trigger (as of last migration run):**

All tables in `public` schema with an `updated_at` column — currently 43 tables including
`accommodations`, `destinations`, `events`, `posts`, `users`, and every other domain entity.

---

### 1.2 `delete_entity_bookmarks` — cascade bookmark deletion

| Field | Value |
|-------|-------|
| **Function name** | `delete_entity_bookmarks()` |
| **Trigger names** | `trg_delete_bookmarks_on_accommodations`, `trg_delete_bookmarks_on_destinations`, `trg_delete_bookmarks_on_events`, `trg_delete_bookmarks_on_users`, `trg_delete_bookmarks_on_posts` (AFTER DELETE); `trg_softdelete_bookmarks_on_accommodations`, `trg_softdelete_bookmarks_on_destinations`, `trg_softdelete_bookmarks_on_events`, `trg_softdelete_bookmarks_on_users`, `trg_softdelete_bookmarks_on_posts` (AFTER UPDATE, added by 0014) |
| **Attached to** | `accommodations`, `destinations`, `events`, `users`, `posts` |
| **Event** | `AFTER DELETE` (hard delete) and `AFTER UPDATE` (soft delete) |
| **Granularity** | `FOR EACH ROW` |
| **Purpose** | Deletes all rows from `user_bookmarks` where `entity_id = OLD.id` and `entity_type` matches the entity. Fires on hard delete (AFTER DELETE) and on soft-delete (AFTER UPDATE when `OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL`). |
| **Migration file** | `manual/0006_delete_entity_bookmarks_trigger.sql` (original), `manual/0014_extend_delete_entity_bookmarks_trigger.sql` (soft-delete extension) |

**Notes:**

- Uses `TG_TABLE_NAME` to dispatch to the correct `entity_type` value (uppercase enum literals:
  `ACCOMMODATION`, `DESTINATION`, `EVENT`, `USER`, `POST`).
- The users table is named `users` (plural). Earlier history referenced a quoted `"user"` table;
  that was a reconstruction artifact and has been corrected.
- Triggers are dropped with `DROP TRIGGER IF EXISTS` and recreated so the correct function version
  is always attached on re-apply.
- Migration 0014 extends the function to handle `TG_OP = 'UPDATE'` and adds 5 additional
  `AFTER UPDATE` triggers (`trg_softdelete_bookmarks_on_*`). The AFTER DELETE triggers from 0006
  remain unchanged. The down migration restores the pre-0014 function body and drops the UPDATE
  triggers.
- The soft-delete guard in the function body (`OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL`)
  ensures only genuine soft-delete transitions trigger bookmark cleanup — not other UPDATE operations.

---

## 2. Materialized View: `search_index`

| Field | Value |
|-------|-------|
| **View name** | `search_index` |
| **Source tables** | `accommodations`, `destinations`, `events`, `posts` |
| **Columns** | `entity_type text`, `entity_id text`, `name text`, `description text`, `tsv tsvector` |
| **Filter** | `WHERE deleted_at IS NULL` on each source table |
| **tsvector language** | `spanish` |
| **Migration file** | `manual/0001_search_index_materialized_view.sql` |

### 2.1 GIN Index on `tsv`

| Field | Value |
|-------|-------|
| **Index name** | `idx_search_index_tsv` |
| **Index type** | GIN |
| **Column** | `tsv` |
| **Purpose** | Enables fast full-text search queries (`@@ to_tsquery(...)`) against the materialized view |
| **Migration file** | `manual/0002_search_index_gin_index.sql` |

### 2.2 UNIQUE Index on `(entity_type, entity_id)`

| Field | Value |
|-------|-------|
| **Index name** | `idx_search_index_entity_unique` |
| **Index type** | B-tree UNIQUE |
| **Columns** | `(entity_type, entity_id)` |
| **Purpose** | Required to allow `REFRESH MATERIALIZED VIEW CONCURRENTLY search_index`. Without this index, only the blocking `REFRESH MATERIALIZED VIEW` variant is usable. |
| **Migration file** | `manual/0003_search_index_entity_unique_index.sql` |

### 2.3 Refresh Function

| Field | Value |
|-------|-------|
| **Function name** | `refresh_search_index()` |
| **Returns** | `void` |
| **Implementation** | `REFRESH MATERIALIZED VIEW CONCURRENTLY search_index` |
| **Caller** | API cron job scheduler |
| **Migration file** | `manual/0004_refresh_search_index_function.sql` |

**Notes:**

- `REFRESH MATERIALIZED VIEW CONCURRENTLY` requires a unique index on the view; migration 0003
  provides it.
- The `pg_cron` schedule is intentionally omitted from the migration; the API's cron infrastructure
  handles scheduling instead.
- After a fresh `db:fresh-dev`, the view will be empty until the first refresh. Call
  `SELECT refresh_search_index();` manually after the initial apply if you need data immediately.

---

## 3. CHECK Constraints

The old-billing CHECK constraints that used to be documented here
(`billing_addon_purchases`, `billing_subscription_events`) went away with those
tables (HOS-1416) and their extras file (HOS-1419).

HOS-2637 extra `064` enforces recurrence field ranges and presence, positive
edition limits, the catch-up window range, supported locales (with at least one
enabled locale and no duplicates per version), and schedule and content-type
provenance for campaigns linked to a run. Extra `064` retires the legacy partial
index only once the replacement is valid.

The replacement `newsletter_campaigns_run_locale_segment_uniq` index enforces
uniqueness on `(run_id, locale_filter, segment_key)`. Null run IDs remain distinct,
so manual campaigns are unrestricted. It is declared in
[`newsletter_campaigns.dbschema.ts`](../src/schemas/newsletter/newsletter_campaigns.dbschema.ts)
and created by [migration 0285](../src/migrations/0285_hos2940_newsletter_segments.sql).
Make future changes to this index in the schema and generate a migration.

---

## 4. Functional / JSONB Indexes

### 4.1 `idx_notification_log_idempotency_key`

| Field | Value |
|-------|-------|
| **Index name** | `idx_notification_log_idempotency_key` |
| **Table** | `notification_log` (called `billing_notification_log` until HOS-1419) |
| **Definition** | `UNIQUE ((metadata->>'idempotencyKey')) WHERE metadata->>'idempotencyKey' IS NOT NULL` |
| **Purpose** | Enforces at-least-once notification delivery semantics by rejecting duplicate inserts sharing the same idempotency key when the key is present |
| **Declared in** | `packages/db/src/schemas/notification-log/notification_log.dbschema.ts` (structural carril since HOS-1419; it used to live in `extras/004`) |

---

## 5. Orchestrator: `apply-postgres-extras.sh`

The script `packages/db/scripts/apply-postgres-extras.sh` is a **generic orchestrator** that
iterates every `manual/*.sql` file in lexical order and applies it with
`psql --file --single-transaction`. It is invoked by the `pnpm db:apply-extras` wrapper, and
chained automatically into `db:fresh`, `db:fresh-dev`, and `db:reset`.

### Database URL resolution (precedence)

1. First CLI argument: `packages/db/scripts/apply-postgres-extras.sh "postgresql://..."`
2. Current shell `DATABASE_URL` or `HOSPEDA_DATABASE_URL`
3. `HOSPEDA_DATABASE_URL` extracted from `apps/api/.env.local`

### Idempotency

Every SQL file uses `IF NOT EXISTS`, `CREATE OR REPLACE`, and `DO $$` blocks with existence checks,
so the script is safe to run multiple times. Re-running after adding a new manual file only applies
that file's incremental changes.

### When to run manually

- Under normal workflow you should not need to — the wrapper is chained automatically.
- Re-run after adding a new `manual/*.sql` file.
- Re-run after creating a new table with an `updated_at` column (to attach the
  `set_updated_at` trigger to it).

---

## 6. Verification Queries

Run these after applying to confirm everything is in place:

```sql
-- Materialized view exists
SELECT relname FROM pg_class WHERE relkind = 'm' AND relname = 'search_index';

-- Search-index indexes
SELECT indexname FROM pg_indexes
WHERE tablename = 'search_index'
ORDER BY indexname;

-- Refresh function
SELECT proname FROM pg_proc WHERE proname = 'refresh_search_index';

-- set_updated_at triggers (one per table with updated_at)
SELECT COUNT(*) AS trg_set_updated_at_count
FROM pg_trigger
WHERE tgname LIKE 'trg_set_updated_at_%';

-- delete_entity_bookmarks triggers (AFTER DELETE, should be 5)
SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_name LIKE 'trg_delete_bookmarks_%'
ORDER BY event_object_table;

-- soft-delete bookmark cleanup triggers (AFTER UPDATE, should be 5, added by 0014)
SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_name LIKE 'trg_softdelete_bookmarks_%'
ORDER BY event_object_table;

-- Idempotency key index on notification log
SELECT indexname FROM pg_indexes
WHERE tablename = 'notification_log'
  AND indexname = 'idx_notification_log_idempotency_key';
```
