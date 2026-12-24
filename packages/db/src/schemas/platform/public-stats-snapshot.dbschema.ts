import type { PublicStatsSnapshotMetrics, PublicStatsTrackingModeEntry } from '@repo/schemas';
import { PUBLIC_STATS_RANGES, PUBLIC_STATS_SCOPES } from '@repo/schemas';
import {
    date,
    index,
    jsonb,
    pgEnum,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';

/** Scope a public stats snapshot row covers: the whole platform or one vertical. */
export const PublicStatsScopePgEnum = pgEnum('public_stats_scope_enum', [...PUBLIC_STATS_SCOPES]);

/** Preset range a public stats snapshot row covers. */
export const PublicStatsRangePgEnum = pgEnum('public_stats_range_enum', [...PUBLIC_STATS_RANGES]);

/**
 * Daily snapshots behind the public sales stats page (HOS-3217 §6.4).
 *
 * One row per `(snapshot_date, scope, range_key)`: 4 scopes x 7 ranges = 28 rows
 * a day, written all-or-nothing by the `public-stats-snapshot` cron. History is
 * immutable, so there is no `updated_at` and no soft delete; a re-run on the same
 * day replaces the day's rows through the unique index. Only the latest snapshot
 * is ever read, and the cron purges rows older than
 * `PUBLIC_STATS_SNAPSHOT_RETENTION_DAYS` after a successful run.
 *
 * `metrics` holds the RAW (exact) numbers; visibility, minimums and rounding are
 * applied by `applyPublicStatsPolicy` at read time, so a config change reaches
 * the public in seconds without waiting for the next run.
 */
export const publicStatsSnapshots = pgTable(
    'public_stats_snapshots',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Last full market day the snapshot covers (the "cut-off date"). */
        snapshotDate: date('snapshot_date', { mode: 'string' }).notNull(),
        /** Scope of the row. */
        scope: PublicStatsScopePgEnum('scope').notNull(),
        /** Preset range of the row. */
        rangeKey: PublicStatsRangePgEnum('range_key').notNull(),
        /** First day of the real window, inclusive. */
        rangeFrom: date('range_from', { mode: 'string' }).notNull(),
        /** Last day of the real window, inclusive. */
        rangeTo: date('range_to', { mode: 'string' }).notNull(),
        /** Tracking mode in force when the job ran (`consent` | `all`, HOS-3216). */
        trackingMode: varchar('tracking_mode', { length: 16 }).notNull(),
        /** Since when that mode is in force. Null when the key was never written. */
        trackingModeSince: timestamp('tracking_mode_since', { withTimezone: true }),
        /** `[{ mode, since }]`, carried over from the previous snapshot and extended on change. */
        trackingModeHistory: jsonb('tracking_mode_history')
            .$type<PublicStatsTrackingModeEntry[]>()
            .notNull(),
        /** Raw metrics, validated by `PublicStatsSnapshotMetricsSchema`. */
        metrics: jsonb('metrics').$type<PublicStatsSnapshotMetrics>().notNull(),
        /** When the row was generated. */
        generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [
        uniqueIndex('public_stats_snapshots_date_scope_range_uq').on(
            table.snapshotDate,
            table.scope,
            table.rangeKey
        ),
        index('public_stats_snapshots_range_scope_date_idx').on(
            table.rangeKey,
            table.scope,
            table.snapshotDate.desc()
        )
    ]
);

/** Row shape returned by SELECT queries. */
export type SelectPublicStatsSnapshot = typeof publicStatsSnapshots.$inferSelect;

/** Row shape expected by INSERT statements. */
export type InsertPublicStatsSnapshot = typeof publicStatsSnapshots.$inferInsert;
