/**
 * @file entity-view.model.ts
 *
 * Lean, standalone model for the `entity_views` append-only telemetry table.
 *
 * **Why NOT BaseModelImpl:**
 * `BaseModelImpl` hard-assumes `deletedAt` (soft-delete), `updatedAt` and audit
 * columns (`createdById`, `updatedById`, `adminInfo`) that the `entity_views`
 * table intentionally omits (SPEC-159 tech-analysis §5, approved deviation).
 * Extending `BaseModelImpl` would inherit `softDelete()` / `restore()` / `update()`
 * methods that would throw at runtime because those columns do not exist on the
 * table. A standalone class is the correct choice here — same pattern as any
 * utility table that deviates from the standard audit convention.
 *
 * **Dedup semantics (T-004 contract):**
 * - `unique`  = COUNT(DISTINCT visitor_hash) within the window.
 * - `total`   = number of *deduplicated* visits: repeated views by the same
 *               `visitorHash` for the same entity within a **30-minute bucket**
 *               collapse to one visit. Implemented via
 *               `COUNT(DISTINCT (visitor_hash, floor(epoch/1800)))` using a raw
 *               `sql` fragment (Drizzle does not expose FLOOR/epoch arithmetic as
 *               typed helpers). Raw `sql` inside a model method is acceptable per
 *               repo conventions; all values are bound via Drizzle parameterization
 *               — no untrusted string interpolation.
 *
 * @see packages/db/src/schemas/entity-view/entity_view.dbschema.ts
 * @see SPEC-159 tech-analysis §4–§5
 */

import { EntityTypeEnum, type EntityViewStats, type TrackableEntityType } from '@repo/schemas';
import { getLocalDayWindow, getLocalMonthWindow } from '@repo/utils';
import { lt, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type {
    InsertEntityView,
    SelectEntityView
} from '../../schemas/entity-view/entity_view.dbschema.ts';
import { entityViews } from '../../schemas/entity-view/entity_view.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { marketTimezoneSql } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

// ─── Input / output types ────────────────────────────────────────────────────

/**
 * Input to record a single view event.
 */
export interface InsertViewInput {
    /** Trackable entity type: 'ACCOMMODATION' | 'POST' | 'EVENT'. */
    readonly entityType: TrackableEntityType;
    /** UUID of the viewed entity. */
    readonly entityId: string;
    /**
     * Salted daily hash of the visitor fingerprint, or `'user:<uuid>'` for
     * authenticated viewers. Used for deduplication within the TTL window.
     */
    readonly visitorHash: string;
    /** Whether the viewer was authenticated at the time of the view. */
    readonly isAuthenticated: boolean;
}

/**
 * Input to retrieve aggregated stats for a batch of entities.
 */
export interface GetStatsForEntitiesInput {
    /** Shared entity type for all IDs in the batch. */
    readonly entityType: TrackableEntityType;
    /** Array of entity UUIDs to aggregate. Must not be empty. */
    readonly entityIds: readonly string[];
    /**
     * Rolling window in days. Only 7 and 30 are accepted by the service layer
     * (SPEC-159 §5), but the model accepts any positive integer for flexibility.
     */
    readonly windowDays: number;
}

/**
 * Input to retrieve aggregated stats for a batch of entities over an explicit
 * half-open instant range (HOS-2371).
 */
export interface GetStatsForEntitiesInRangeInput {
    /** Shared entity type for all IDs in the batch. */
    readonly entityType: TrackableEntityType;
    /** Array of entity UUIDs to aggregate. Must not be empty. */
    readonly entityIds: readonly string[];
    /** First instant counted (INCLUSIVE): `viewed_at >= from`. */
    readonly from: Date;
    /** First instant NOT counted (EXCLUSIVE): `viewed_at < toExclusive`. */
    readonly toExclusive: Date;
}

/**
 * Input to retrieve the top-N most-viewed entities for a given entity type
 * over a rolling window. (SPEC-197 §4.1 method A)
 */
export interface GetTopViewedEntitiesInput {
    /** Entity type to filter by. */
    readonly entityType: TrackableEntityType;
    /** Rolling window in days (typically 7 or 30). */
    readonly windowDays: number;
    /** Maximum number of results to return (1–50 in practice). */
    readonly limit: number;
}

/**
 * Input to retrieve the daily view-count series grouped by entity type
 * over a rolling window. (SPEC-197 §4.1 method B)
 */
export interface GetDailySeriesInput {
    /**
     * Rolling window in days. V1 always passes 30.
     * The model accepts any positive integer; gap-filling is a service concern.
     */
    readonly windowDays: number;
}

/**
 * Input to retrieve daily view-count totals restricted to a given set of
 * accommodation IDs, summed across all of them per day (SPEC-207 §4.1).
 *
 * Unlike {@link GetDailySeriesInput} (which is platform-wide and grouped by
 * entity type), this variant filters by an explicit IN-list of entity IDs and
 * aggregates all matching rows into a single `total` per calendar day — not
 * split by entity type.
 */
export interface GetDailySeriesForEntityIdsInput {
    /**
     * Shared entity type for all IDs in the batch (accommodation, venue or
     * experience). Required: the query filters on it, and a wrong or missing
     * value matches zero rows (HOS-1265).
     */
    readonly entityType: TrackableEntityType;
    /**
     * Rolling window in days (7 or 30). The model returns only days that have
     * at least one view; gap-filling is a service concern.
     */
    readonly windowDays: number;
    /**
     * Array of listing UUIDs to filter by. Must not be empty; callers
     * should skip this method when the owner has no listings and return
     * an all-zero gap-filled series instead.
     */
    readonly entityIds: readonly string[];
}

/**
 * One row of the per-host daily series result.
 *
 * Unlike {@link DailySeriesRow} this shape has no `entityType` field because
 * the query aggregates across ALL of the host's accommodations per day.
 */
export interface HostDailySeriesRow {
    /** Calendar date in 'YYYY-MM-DD' format. */
    readonly date: string;
    /** Deduplicated total visits across all owned accommodations for this day. */
    readonly total: number;
}

/**
 * Input to retrieve platform-wide view totals grouped by entity type
 * without an IN-list filter. (SPEC-197 §4.1 method C)
 */
export interface GetAdminSummaryTotalsInput {
    /** Rolling window in days (typically 7 or 30). */
    readonly windowDays: number;
}

/**
 * One row of the daily series result.
 */
export interface DailySeriesRow {
    /** Calendar date in 'YYYY-MM-DD' format. */
    readonly date: string;
    /** Entity type for this row. */
    readonly entityType: TrackableEntityType;
    /** Deduplicated total visits for this day (30-min bucket dedup). */
    readonly total: number;
}

/**
 * One row of the admin summary totals result.
 */
export interface AdminSummaryTotalsRow {
    /** Entity type for this row. */
    readonly entityType: TrackableEntityType;
    /** Distinct visitor fingerprints within the window. */
    readonly unique: number;
    /** Deduplicated total visits within the window. */
    readonly total: number;
}

/**
 * Input to retrieve the accommodations a user recently viewed (SPEC-284 §5.6).
 */
export interface GetRecentlyViewedByUserInput {
    /**
     * UUID of the authenticated user, as stored in `visitor_hash` for logged-in
     * viewers (`'user:<uuid>'` — see {@link InsertViewInput.visitorHash}).
     */
    readonly userId: string;
}

/**
 * Result of {@link EntityViewModel.getRecentlyViewedByUser}.
 */
export interface RecentlyViewedByUserResult {
    /**
     * Distinct accommodation UUIDs the user viewed in the last 30 days,
     * ordered by most recent view first (deduplicated by entity, capped at 25).
     */
    readonly accommodationIds: readonly string[];
}

/**
 * Input to purge telemetry rows older than a given threshold.
 */
export interface PurgeOlderThanInput {
    /**
     * Rows with `viewed_at < NOW() - interval '<days> days'` are hard-deleted.
     * The TTL cron uses 95 days (SPEC-159 §5 / T-011).
     */
    readonly days: number;
}

// ─── Raw DB row shapes returned by aggregation queries ───────────────────────

/**
 * Raw shape of one row returned by the `getStatsForEntities` aggregation query.
 * Drizzle returns numeric aggregates as strings from the pg driver; Number()
 * coercion is applied before returning to callers.
 *
 * The index signature is required to satisfy the `Record<string, unknown>`
 * constraint on `db.execute<T>()`.
 */
interface RawStatsRow extends Record<string, unknown> {
    entityId: string;
    unique: string | number;
    total: string | number;
}

/**
 * Raw shape of one row returned by the `getDailySeries` aggregation query.
 * `date` is produced by `to_char` and is always a string. `total` may come
 * back as a string from the pg driver.
 */
interface RawDailySeriesRow extends Record<string, unknown> {
    date: string;
    entityType: string;
    total: string | number;
}

/**
 * Raw shape of one row returned by the `getDailySeriesForEntityIds` aggregation
 * query. `date` is produced by `to_char`. `total` may come back as a string.
 * No `entityType` column — the query aggregates across all entity IDs per day.
 */
interface RawHostDailySeriesRow extends Record<string, unknown> {
    date: string;
    total: string | number;
}

/**
 * Raw shape of one row returned by the `getAdminSummaryTotals` aggregation query.
 */
interface RawSummaryTotalsRow extends Record<string, unknown> {
    entityType: string;
    unique: string | number;
    total: string | number;
}

/**
 * Raw shape of one row returned by the `getRecentlyViewedByUser` query.
 * `lastViewedAt` is only used for ORDER BY / debugging — it is not surfaced
 * in {@link RecentlyViewedByUserResult}.
 */
interface RawRecentlyViewedRow extends Record<string, unknown> {
    entityId: string;
    lastViewedAt: string | Date;
}

// ─── Model ───────────────────────────────────────────────────────────────────

/**
 * Standalone model for the `entity_views` telemetry table (SPEC-159 T-004).
 *
 * Responsibilities:
 *   1. Append view events (fire-and-forget inserts, no synchronous dedup read).
 *   2. Aggregate per-entity stats (unique visitors + deduped total visits) over
 *      a rolling window via a single SQL query.
 *   3. Hard-purge rows older than a TTL threshold (used by the retention cron).
 *
 * All methods accept an optional `tx` parameter to participate in an outer
 * transaction. When omitted, they use the global singleton from `getDb()`.
 *
 * **Singleton export:** `entityViewModel` is the singleton instance for use
 * across the application, mirroring the convention in every other model file.
 */
export class EntityViewModel {
    /**
     * Returns the provided tx if available, otherwise the global db client.
     * Safe to call with undefined.
     */
    private getClient(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Appends a single view event to the `entity_views` table.
     *
     * No synchronous dedup check is performed on insert (insert-always strategy,
     * SPEC-159 tech-analysis §4). Deduplication is applied at query time by
     * `getStatsForEntities`.
     *
     * @param input - The view event to record.
     * @param tx - Optional transaction client.
     * @returns The inserted row.
     * @throws {DbError} If the database operation fails.
     */
    async insertView(input: InsertViewInput, tx?: DrizzleClient): Promise<SelectEntityView> {
        const db = this.getClient(tx);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            isAuthenticated: input.isAuthenticated
        };

        try {
            const row: InsertEntityView = {
                entityType: input.entityType,
                entityId: input.entityId,
                visitorHash: input.visitorHash,
                isAuthenticated: input.isAuthenticated
                // viewedAt has defaultNow() — omitted so the DB sets it
            };

            const [inserted] = await db.insert(entityViews).values(row).returning();

            if (!inserted) {
                throw new Error('Insert returned no row');
            }

            try {
                logQuery('entityViews', 'insertView', logContext, { id: inserted.id });
            } catch {}

            return inserted;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'insertView', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'insertView', logContext, err.message);
        }
    }

    /**
     * Returns aggregated view-count statistics for a batch of entities over a
     * rolling window.
     *
     * **unique** = COUNT(DISTINCT visitor_hash) within the window.
     *
     * **total** = number of deduplicated visits: repeated views by the same
     * `visitorHash` for the same entity within a 30-minute bucket collapse to
     * one visit. Formula:
     * ```sql
     * COUNT(DISTINCT (visitor_hash, FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)))
     * ```
     * The 30-minute bucket constant (1800 seconds) is hardcoded here; changing
     * the dedup window requires a schema/model change, not just a parameter,
     * because it affects how historical rows are interpreted.
     *
     * **Zero-view contract:** Entities that have *no* rows in the window are
     * **omitted** from the result array (the SQL query only returns rows that
     * exist in the table). The service layer is responsible for normalizing
     * absent entities to `{ unique: 0, total: 0 }` if a guaranteed response for
     * every requested ID is needed.
     *
     * @param input - entityType, entityIds, and windowDays.
     * @param tx - Optional transaction client.
     * @returns Array of `EntityViewStats` (one entry per entity that has at
     *   least one view in the window). Entities with zero views are omitted.
     * @throws {DbError} If the database operation fails.
     */
    async getStatsForEntities(
        input: GetStatsForEntitiesInput,
        tx?: DrizzleClient
    ): Promise<EntityViewStats[]> {
        const { entityType, entityIds, windowDays } = input;

        if (entityIds.length === 0) {
            return [];
        }

        const db = this.getClient(tx);
        const logContext = { entityType, entityIdCount: entityIds.length, windowDays };

        try {
            const windowStart = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

            // Build the IN-list using Drizzle's sql tag so values are bound as
            // parameterized placeholders, not interpolated strings.
            // We cast each element to uuid explicitly to match the column type.
            const entityIdList = sql.join(
                entityIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );

            /*
             * Aggregation query:
             *   SELECT
             *     entity_id                                           AS "entityId",
             *     COUNT(DISTINCT visitor_hash)                        AS "unique",
             *     COUNT(DISTINCT (
             *       visitor_hash,
             *       FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
             *     ))                                                  AS "total"
             *   FROM entity_views
             *   WHERE entity_type = $1
             *     AND entity_id IN ($2, $3, …)
             *     AND viewed_at > $windowStart
             *   GROUP BY entity_id
             *
             * The composite DISTINCT on (visitor_hash, 30-min-bucket) deduplicates
             * repeat views from the same visitor within any 30-minute window while
             * counting separate buckets as distinct visits.
             */
            const rows = await db.execute<RawStatsRow>(sql`
                SELECT
                    entity_id                                                    AS "entityId",
                    COUNT(DISTINCT visitor_hash)::int                            AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                                      AS "total"
                FROM entity_views
                WHERE entity_type = ${entityType}::entity_type_enum
                  AND entity_id IN (${entityIdList})
                  AND viewed_at > ${windowStart}
                GROUP BY entity_id
            `);

            // pg driver returns rows as an object with a `rows` property.
            const rawRows: RawStatsRow[] = Array.isArray(rows)
                ? (rows as RawStatsRow[])
                : ((rows as { rows?: RawStatsRow[] }).rows ?? []);

            const stats: EntityViewStats[] = rawRows.map((row) => ({
                entityId: row.entityId,
                unique: Number(row.unique),
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getStatsForEntities', logContext, {
                    rowCount: stats.length
                });
            } catch {}

            return stats;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getStatsForEntities', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getStatsForEntities', logContext, err.message);
        }
    }

    /**
     * Returns aggregated view-count statistics for a batch of entities over an
     * explicit half-open range `[from, toExclusive)` (HOS-2371).
     *
     * Same aggregation as {@link getStatsForEntities} (`unique` = distinct
     * visitors, `total` = distinct `(visitor, 30-minute bucket)` pairs) computed
     * in ONE statement over the whole range. For `total` this equals the sum of
     * the daily series over the same local days in UTC-3 (local midnight, 03:00
     * UTC, sits on a 30-minute bucket boundary, so no bucket straddles two days;
     * the integration test pins that parity). `unique` is NOT additive: a visitor
     * seen on two days counts once here and once per day in a series. Entities with no rows in the range are
     * omitted (the service zero-fills them).
     *
     * @param input - entityType, entityIds and the `[from, toExclusive)` range.
     * @param tx - Optional transaction client.
     * @returns One `EntityViewStats` per entity with at least one view in the range.
     * @throws {DbError} If the database operation fails.
     */
    async getStatsForEntitiesInRange(
        input: GetStatsForEntitiesInRangeInput,
        tx?: DrizzleClient
    ): Promise<EntityViewStats[]> {
        const { entityType, entityIds, from, toExclusive } = input;

        if (entityIds.length === 0) {
            return [];
        }

        const db = this.getClient(tx);
        const logContext = {
            entityType,
            entityIdCount: entityIds.length,
            from: from.toISOString(),
            toExclusive: toExclusive.toISOString()
        };

        try {
            const entityIdList = sql.join(
                entityIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );

            const rows = await db.execute<RawStatsRow>(sql`
                SELECT
                    entity_id                                                    AS "entityId",
                    COUNT(DISTINCT visitor_hash)::int                            AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                                      AS "total"
                FROM entity_views
                WHERE entity_type = ${entityType}::entity_type_enum
                  AND entity_id IN (${entityIdList})
                  AND viewed_at >= ${from}
                  AND viewed_at < ${toExclusive}
                GROUP BY entity_id
            `);

            const rawRows: RawStatsRow[] = Array.isArray(rows)
                ? (rows as RawStatsRow[])
                : ((rows as { rows?: RawStatsRow[] }).rows ?? []);

            const stats: EntityViewStats[] = rawRows.map((row) => ({
                entityId: row.entityId,
                unique: Number(row.unique),
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getStatsForEntitiesInRange', logContext, {
                    rowCount: stats.length
                });
            } catch {}

            return stats;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getStatsForEntitiesInRange', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getStatsForEntitiesInRange', logContext, err.message);
        }
    }

    /**
     * Returns the top-N most-viewed entities for a given entity type over a
     * rolling window, ordered by deduplicated total visits descending.
     *
     * Entities with zero views in the window are NOT returned (GROUP BY omits
     * them naturally). The caller receives at most `limit` rows.
     *
     * All query parameters are bound as Drizzle-parameterized values — no
     * string interpolation of `entityType`, `windowDays`, or `limit`.
     * `entityType` is cast to `entity_type_enum` following the precedent in
     * `getStatsForEntities`.
     *
     * The alias `"total"` needs no quoting, but `"unique"` (a PG reserved word)
     * MUST be double-quoted in the SQL text (SPEC-159 / SPEC-197 rule).
     *
     * **Window semantics:** `windowStart` is anchored to local midnight
     * (`MARKET_TIMEZONE`) of the oldest calendar date in the range, so the
     * SQL window covers exactly the same `windowDays` local calendar dates
     * as the service-layer gap-fill (`today - (windowDays - 1)` through
     * `today` inclusive, both in `MARKET_TIMEZONE`). The SQL uses
     * `viewed_at >= windowStart` (inclusive) to match that range.
     *
     * @param input - entityType, windowDays, and limit.
     * @param tx - Optional transaction client.
     * @returns Array of `EntityViewStats` ordered by `total DESC`, length ≤ limit.
     * @throws {DbError} If the database operation fails.
     */
    async getTopViewedEntities(
        input: GetTopViewedEntitiesInput,
        tx?: DrizzleClient
    ): Promise<EntityViewStats[]> {
        const { entityType, windowDays, limit } = input;
        const db = this.getClient(tx);
        const logContext = { entityType, windowDays, limit };

        try {
            // Anchor to local midnight of the oldest day in the window (HOS-1169)
            // so the SQL range matches the service-layer gap-fill calendar
            // exactly: [today - (windowDays - 1) days .. today] inclusive, both
            // computed in MARKET_TIMEZONE.
            const { windowStart } = getLocalDayWindow({ windowDays });

            /*
             * SELECT
             *   entity_id                                              AS "entityId",
             *   COUNT(DISTINCT visitor_hash)::int                      AS "unique",
             *   COUNT(DISTINCT (visitor_hash, FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)))::int
             *                                                          AS "total"
             * FROM entity_views
             * WHERE entity_type = $entityType::entity_type_enum
             *   AND viewed_at >= $windowStart   -- >= UTC-midnight of oldest gap-filled date
             * GROUP BY entity_id
             * ORDER BY "total" DESC
             * LIMIT $limit
             */
            const rows = await db.execute<RawStatsRow>(sql`
                SELECT
                    entity_id                                                    AS "entityId",
                    COUNT(DISTINCT visitor_hash)::int                            AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                                      AS "total"
                FROM entity_views
                WHERE entity_type = ${entityType}::entity_type_enum
                  AND viewed_at >= ${windowStart}
                GROUP BY entity_id
                ORDER BY "total" DESC
                LIMIT ${limit}
            `);

            const rawRows: RawStatsRow[] = Array.isArray(rows)
                ? (rows as RawStatsRow[])
                : ((rows as { rows?: RawStatsRow[] }).rows ?? []);

            const stats: EntityViewStats[] = rawRows.map((row) => ({
                entityId: row.entityId,
                unique: Number(row.unique),
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getTopViewedEntities', logContext, {
                    rowCount: stats.length
                });
            } catch {}

            return stats;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getTopViewedEntities', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getTopViewedEntities', logContext, err.message);
        }
    }

    /**
     * Returns date-bucketed view counts grouped by day and entity type over a
     * rolling window.
     *
     * Only days that have at least one view are returned — gap-filling (ensuring
     * every calendar day in the window appears, even as 0) is a **service-layer
     * concern** (`getAdminDailySeries`). The model stays lean and returns only
     * rows present in the table.
     *
     * Date strings in the result are always in `'YYYY-MM-DD'` format, produced
     * by `to_char(DATE_TRUNC('day', viewed_at AT TIME ZONE MARKET_TIMEZONE), 'YYYY-MM-DD')`
     * — grouped by LOCAL calendar day (HOS-1169), not UTC. `AT TIME ZONE` on a
     * `timestamptz` column converts it to that zone's wall-clock time (as a
     * plain `timestamp`), which is exactly what `DATE_TRUNC('day', ...)` needs
     * to truncate.
     *
     * **Window semantics:** `windowStart` is anchored to local midnight
     * (`MARKET_TIMEZONE`) of the oldest calendar date in the range so the SQL
     * window covers exactly the same `windowDays` local calendar dates as the
     * service-layer gap-fill. The SQL uses `viewed_at >= windowStart`
     * (inclusive) to include that day fully.
     *
     * @param input - windowDays (always 30 for V1 callers).
     * @param tx - Optional transaction client.
     * @returns Array of `DailySeriesRow` ordered by date ASC, entityType ASC.
     * @throws {DbError} If the database operation fails.
     */
    async getDailySeries(
        input: GetDailySeriesInput,
        tx?: DrizzleClient
    ): Promise<DailySeriesRow[]> {
        const { windowDays } = input;
        const db = this.getClient(tx);
        const logContext = { windowDays };

        try {
            // Anchor to local midnight of the oldest day in the window (HOS-1169)
            // so the SQL range matches the service-layer gap-fill calendar
            // exactly: [today - (windowDays - 1) days .. today] inclusive, both
            // computed in MARKET_TIMEZONE.
            const { windowStart } = getLocalDayWindow({ windowDays });

            /*
             * SELECT
             *   to_char(DATE_TRUNC('day', viewed_at AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD')
             *                                                        AS "date",
             *   entity_type                                          AS "entityType",
             *   COUNT(DISTINCT (visitor_hash, FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)))::int
             *                                                        AS "total"
             * FROM entity_views
             * WHERE viewed_at >= $windowStart   -- >= local midnight of oldest gap-filled date
             * GROUP BY DATE_TRUNC('day', viewed_at AT TIME ZONE 'America/Argentina/Buenos_Aires'), entity_type
             * ORDER BY "date" ASC, entity_type ASC
             */
            const rows = await db.execute<RawDailySeriesRow>(sql`
                SELECT
                    to_char(DATE_TRUNC('day', viewed_at AT TIME ZONE ${marketTimezoneSql()}), 'YYYY-MM-DD') AS "date",
                    entity_type                                          AS "entityType",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                              AS "total"
                FROM entity_views
                WHERE viewed_at >= ${windowStart}
                GROUP BY DATE_TRUNC('day', viewed_at AT TIME ZONE ${marketTimezoneSql()}), entity_type
                ORDER BY "date" ASC, entity_type ASC
            `);

            const rawRows: RawDailySeriesRow[] = Array.isArray(rows)
                ? (rows as RawDailySeriesRow[])
                : ((rows as { rows?: RawDailySeriesRow[] }).rows ?? []);

            const series: DailySeriesRow[] = rawRows.map((row) => ({
                date: row.date,
                entityType: row.entityType as TrackableEntityType,
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getDailySeries', logContext, {
                    rowCount: series.length
                });
            } catch {}

            return series;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getDailySeries', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getDailySeries', logContext, err.message);
        }
    }

    /**
     * Returns date-bucketed view totals restricted to a given set of entity IDs
     * of a single entity type, summed across ALL matching IDs per day.
     *
     * Unlike {@link getDailySeries} (platform-wide, grouped by entity type),
     * this query filters by an explicit `entity_id IN (...)` clause and produces
     * one row per calendar day with a single `total` count across all supplied
     * IDs. Designed for the per-host daily-series chart (SPEC-207 §4.1).
     *
     * Only days that have at least one view in the window are returned — gap-filling
     * (ensuring every calendar day in the window appears, even as 0) is a
     * **service-layer concern** (`getDailySeriesForHostAccommodations`).
     *
     * Date strings in the result are always in `'YYYY-MM-DD'` format.
     *
     * **Window semantics:** `windowStart` is anchored to local midnight
     * (`MARKET_TIMEZONE`) of the oldest calendar date in the range, matching
     * the convention in {@link getDailySeries} (HOS-1169).
     *
     * @param input - entityType, windowDays and entityIds (must be non-empty).
     * @param tx - Optional transaction client.
     * @returns Array of {@link HostDailySeriesRow} ordered by date ASC.
     * @throws {DbError} If the database operation fails.
     */
    async getDailySeriesForEntityIds(
        input: GetDailySeriesForEntityIdsInput,
        tx?: DrizzleClient
    ): Promise<HostDailySeriesRow[]> {
        const { entityType, windowDays, entityIds } = input;

        if (entityIds.length === 0) {
            return [];
        }

        const db = this.getClient(tx);
        const logContext = { entityType, windowDays, entityIdCount: entityIds.length };

        try {
            const { windowStart } = getLocalDayWindow({ windowDays });

            // Build the IN-list using Drizzle's sql tag — values are bound as
            // parameterized placeholders, not interpolated strings.
            const entityIdList = sql.join(
                entityIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );

            /*
             * SELECT
             *   to_char(DATE_TRUNC('day', viewed_at AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD')
             *                                                        AS "date",
             *   COUNT(DISTINCT (visitor_hash, FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)))::int
             *                                                        AS "total"
             * FROM entity_views
             * WHERE entity_type = $1::entity_type_enum   -- bound from input.entityType
             *   AND entity_id IN ($2, $3, …)
             *   AND viewed_at >= $windowStart
             * GROUP BY DATE_TRUNC('day', viewed_at AT TIME ZONE 'America/Argentina/Buenos_Aires')
             * ORDER BY "date" ASC
             */
            const rows = await db.execute<RawHostDailySeriesRow>(sql`
                SELECT
                    to_char(DATE_TRUNC('day', viewed_at AT TIME ZONE ${marketTimezoneSql()}), 'YYYY-MM-DD') AS "date",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                              AS "total"
                FROM entity_views
                WHERE entity_type = ${entityType}::entity_type_enum
                  AND entity_id IN (${entityIdList})
                  AND viewed_at >= ${windowStart}
                GROUP BY DATE_TRUNC('day', viewed_at AT TIME ZONE ${marketTimezoneSql()})
                ORDER BY "date" ASC
            `);

            const rawRows: RawHostDailySeriesRow[] = Array.isArray(rows)
                ? (rows as RawHostDailySeriesRow[])
                : ((rows as { rows?: RawHostDailySeriesRow[] }).rows ?? []);

            const series: HostDailySeriesRow[] = rawRows.map((row) => ({
                date: row.date,
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getDailySeriesForEntityIds', logContext, {
                    rowCount: series.length
                });
            } catch {}

            return series;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getDailySeriesForEntityIds', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getDailySeriesForEntityIds', logContext, err.message);
        }
    }

    /**
     * Returns platform-wide view totals grouped by entity type over a rolling
     * window, without any `entity_id` IN-list filter.
     *
     * Designed for the admin summary card (`GET /admin/views/summary`). Calling
     * `getStatsForEntities` with "all entity IDs" is not practical; this method
     * groups by `entity_type` directly so no ID enumeration is needed
     * (SPEC-197 §4.1 method C / §4.2 note).
     *
     * Entity types with zero views in the window are NOT returned — the service
     * layer zero-fills missing entity types.
     *
     * **Window semantics:** `windowStart` is anchored to local midnight
     * (`MARKET_TIMEZONE`) of the oldest calendar date in the range —
     * day-granularity only, not sub-day precision (HOS-1169). The SQL uses
     * `viewed_at >= windowStart` (inclusive) to match the same `windowDays`
     * calendar dates the service-layer zero-fill iterates.
     *
     * @param input - windowDays (7 or 30).
     * @param tx - Optional transaction client.
     * @returns Array of `AdminSummaryTotalsRow`, one row per entity type present.
     * @throws {DbError} If the database operation fails.
     */
    async getAdminSummaryTotals(
        input: GetAdminSummaryTotalsInput,
        tx?: DrizzleClient
    ): Promise<AdminSummaryTotalsRow[]> {
        const { windowDays } = input;
        const db = this.getClient(tx);
        const logContext = { windowDays };

        try {
            // Anchor to local midnight of the oldest day in the window (HOS-1169)
            // so the SQL range matches the service-layer zero-fill calendar
            // exactly: [today - (windowDays - 1) days .. today] inclusive, both
            // computed in MARKET_TIMEZONE.
            const { windowStart } = getLocalDayWindow({ windowDays });

            /*
             * SELECT
             *   entity_type                                            AS "entityType",
             *   COUNT(DISTINCT visitor_hash)::int                      AS "unique",
             *   COUNT(DISTINCT (visitor_hash, FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)))::int
             *                                                          AS "total"
             * FROM entity_views
             * WHERE viewed_at >= $windowStart   -- >= local midnight of oldest calendar date
             * GROUP BY entity_type
             */
            const rows = await db.execute<RawSummaryTotalsRow>(sql`
                SELECT
                    entity_type                                                  AS "entityType",
                    COUNT(DISTINCT visitor_hash)::int                            AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int                                                      AS "total"
                FROM entity_views
                WHERE viewed_at >= ${windowStart}
                GROUP BY entity_type
            `);

            const rawRows: RawSummaryTotalsRow[] = Array.isArray(rows)
                ? (rows as RawSummaryTotalsRow[])
                : ((rows as { rows?: RawSummaryTotalsRow[] }).rows ?? []);

            const totals: AdminSummaryTotalsRow[] = rawRows.map((row) => ({
                entityType: row.entityType as TrackableEntityType,
                unique: Number(row.unique),
                total: Number(row.total)
            }));

            try {
                logQuery('entityViews', 'getAdminSummaryTotals', logContext, {
                    rowCount: totals.length
                });
            } catch {}

            return totals;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getAdminSummaryTotals', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getAdminSummaryTotals', logContext, err.message);
        }
    }

    /**
     * Returns the accommodations a user recently viewed, most-recent first
     * (SPEC-284 §5.6 — closes the data-layer gap for the recommendations feed).
     *
     * Filters on `visitor_hash = 'user:<userId>'` (the convention used for
     * authenticated viewers — see {@link InsertViewInput.visitorHash} and
     * `computeVisitorHash` in `apps/api/src/utils/visitor-hash.ts`) and
     * `entity_type = 'ACCOMMODATION'`. Only the last 30 days are considered.
     *
     * **Dedup semantics:** unlike {@link getStatsForEntities} (which dedupes by
     * 30-minute visit bucket for counting), this method returns each viewed
     * accommodation **once**, ordered by its most recent `viewed_at` — repeat
     * views of the same accommodation do not produce duplicate entries or bump
     * the result past the 25-item cap.
     *
     * @param input - userId of the authenticated viewer.
     * @param tx - Optional transaction client.
     * @returns `{ accommodationIds }` ordered by most recent view first,
     *   length ≤ 25.
     * @throws {DbError} If the database operation fails.
     */
    async getRecentlyViewedByUser(
        input: GetRecentlyViewedByUserInput,
        tx?: DrizzleClient
    ): Promise<RecentlyViewedByUserResult> {
        const { userId } = input;
        const db = this.getClient(tx);
        const logContext = { userId };

        try {
            const visitorHash = `user:${userId}`;

            /*
             * SELECT
             *   entity_id                AS "entityId",
             *   MAX(viewed_at)            AS "lastViewedAt"
             * FROM entity_views
             * WHERE visitor_hash = $visitorHash
             *   AND entity_type = 'ACCOMMODATION'::entity_type_enum
             *   AND viewed_at >= NOW() - interval '30 days'
             * GROUP BY entity_id
             * ORDER BY "lastViewedAt" DESC
             * LIMIT 25
             */
            const rows = await db.execute<RawRecentlyViewedRow>(sql`
                SELECT
                    entity_id                                              AS "entityId",
                    MAX(viewed_at)                                         AS "lastViewedAt"
                FROM entity_views
                WHERE visitor_hash = ${visitorHash}
                  AND entity_type = ${EntityTypeEnum.ACCOMMODATION}::entity_type_enum
                  AND viewed_at >= NOW() - interval '30 days'
                GROUP BY entity_id
                ORDER BY "lastViewedAt" DESC
                LIMIT 25
            `);

            const rawRows: RawRecentlyViewedRow[] = Array.isArray(rows)
                ? (rows as RawRecentlyViewedRow[])
                : ((rows as { rows?: RawRecentlyViewedRow[] }).rows ?? []);

            const accommodationIds = rawRows.map((row) => row.entityId);

            try {
                logQuery('entityViews', 'getRecentlyViewedByUser', logContext, {
                    rowCount: accommodationIds.length
                });
            } catch {}

            return { accommodationIds };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'getRecentlyViewedByUser', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'getRecentlyViewedByUser', logContext, err.message);
        }
    }

    /**
     * Aggregates one calendar month of views into `entity_view_monthly_rollups`
     * (HOS-1063 A-6), for EVERY trackable entity type present in that month.
     *
     * Written as a single `INSERT … SELECT … ON CONFLICT DO UPDATE`, so the
     * whole month is one statement: no rows travel to the application, and a
     * re-run over a month whose source rows still exist CORRECTS the stored
     * totals rather than duplicating them. That idempotency is load-bearing —
     * repairing a failed cron run is the normal reason this runs twice, and
     * without the unique key behind it a retry would double every number.
     *
     * **No entity-type filter, on purpose.** A rollup that covered only PARTNER
     * would be a table that silently returns zeros the first time anyone reads
     * it for accommodations, and filtering to one type costs strictly more code
     * than not filtering (OQ-1). AC-17 asserts this with two entity types,
     * because a rollup covering one is indistinguishable from a correct one when
     * only that one is tested.
     *
     * `total` uses the same 30-minute dedup bucket the live window uses, so a
     * rolled-up month and a live month are the same measurement rather than two
     * that happen to share a name.
     *
     * ## The month boundaries are resolved in TypeScript, not in SQL
     *
     * `getLocalMonthWindow` turns the requested month into a half-open
     * `[monthStart, nextMonthStart)` pair of UTC instants plus a `'YYYY-MM-01'`
     * label, and the statement below carries no time zone at all. Two reasons,
     * and the first one is not a preference:
     *
     * 1. **The `DATE_TRUNC(... AT TIME ZONE $tz)` form could not execute.**
     *    `MARKET_TIMEZONE` is a plain string, so each interpolation emitted a
     *    DISTINCT placeholder — `$1` in the SELECT, `$5` in the GROUP BY — and
     *    Postgres compares `GROUP BY` expressions by node identity, not by
     *    bound value. It rejected the statement at parse time, every time:
     *    `column "entity_views.viewed_at" must appear in the GROUP BY clause`.
     *    The cron would have run daily, logged a `DbError`, written zero rows,
     *    and the 95-day purge would then have destroyed the only data this job
     *    exists to preserve — silently, because nobody reads a rollup table.
     *    (`marketTimezoneSql()` in `../../utils/drizzle-helpers.ts` is the fix
     *    for statements that genuinely need the zone inside SQL; this one does
     *    not need it at all, which is strictly better.)
     * 2. **`WHERE DATE_TRUNC(...)` is not sargable.** It wraps the indexed
     *    column in a function, so `idx_entity_views_time` cannot be used and the
     *    whole table is scanned — twice a day, forever. `viewed_at >= $start AND
     *    viewed_at < $end` uses the index.
     *
     * @param input.month - Any date inside the calendar month to roll up.
     * @param tx - Optional transaction client.
     * @returns The number of rollup rows written or updated.
     * @throws {DbError} If the database operation fails.
     */
    async rollUpMonth(input: { readonly month: Date }, tx?: DrizzleClient): Promise<number> {
        const db = this.getClient(tx);
        const { monthStart, nextMonthStart, monthLabel } = getLocalMonthWindow({
            instant: input.month
        });
        const logContext = { month: monthLabel };

        try {
            /*
             * No RETURNING clause: the previous version returned one row per
             * rolled-up entity, which on `entity_views` is every accommodation,
             * post and event with traffic that month — dragged into the process
             * twice a day to be counted and discarded. `rowCount` is what the
             * caller actually wants and it costs nothing.
             */
            const result = await db.execute(sql`
                INSERT INTO entity_view_monthly_rollups
                    (entity_type, entity_id, month, total, unique_visitors)
                SELECT
                    entity_type,
                    entity_id,
                    ${monthLabel}::date,
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM viewed_at) / 1800)
                    ))::int,
                    COUNT(DISTINCT visitor_hash)::int
                FROM entity_views
                WHERE viewed_at >= ${monthStart}
                  AND viewed_at < ${nextMonthStart}
                GROUP BY
                    entity_type,
                    entity_id
                ON CONFLICT (entity_type, entity_id, month) DO UPDATE SET
                    total = EXCLUDED.total,
                    unique_visitors = EXCLUDED.unique_visitors
            `);

            const written = (result as { rowCount?: number | null }).rowCount ?? 0;

            try {
                logQuery('entityViews', 'rollUpMonth', logContext, { written });
            } catch {}

            return written;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'rollUpMonth', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'rollUpMonth', logContext, err.message);
        }
    }

    /**
     * Hard-deletes all rows with `viewed_at < NOW() - interval '<days> days'`.
     *
     * Intended for the TTL retention cron (SPEC-159 T-011, 95-day horizon).
     * Uses a parameterized interval expression to avoid string interpolation.
     *
     * @param input.days - Retention threshold in days. Rows older than this are deleted.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     * @throws {DbError} If the database operation fails.
     */
    async purgeOlderThan(input: PurgeOlderThanInput, tx?: DrizzleClient): Promise<number> {
        const { days } = input;
        const db = this.getClient(tx);
        const logContext = { days };

        try {
            const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

            const deleted = await db
                .delete(entityViews)
                .where(lt(entityViews.viewedAt, cutoff))
                .returning({ id: entityViews.id });

            const count = deleted.length;

            try {
                logQuery('entityViews', 'purgeOlderThan', logContext, { deleted: count });
            } catch {}

            return count;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityViews', 'purgeOlderThan', logContext, err);
            } catch {}
            throw new DbError('entityViews', 'purgeOlderThan', logContext, err.message);
        }
    }
}

/** Singleton instance of EntityViewModel for use across the application. */
export const entityViewModel = new EntityViewModel();
