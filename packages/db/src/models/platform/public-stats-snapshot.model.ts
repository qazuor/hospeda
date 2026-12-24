import type { PublicStatsRange } from '@repo/schemas';
import { and, desc, eq, lt } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type InsertPublicStatsSnapshot,
    publicStatsSnapshots,
    type SelectPublicStatsSnapshot
} from '../../schemas/platform/public-stats-snapshot.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Inferred row type for `public_stats_snapshots`. */
export type PublicStatsSnapshotRecord = SelectPublicStatsSnapshot;

/**
 * Model for `public_stats_snapshots` (HOS-3217 §6.4): the daily rows the public
 * sales stats page reads. Append-and-replace: a day's rows are rewritten as a
 * unit, never edited one by one, and nothing is soft-deleted.
 */
export class PublicStatsSnapshotModel extends BaseModelImpl<PublicStatsSnapshotRecord> {
    protected table = publicStatsSnapshots;
    public entityName = 'public_stats_snapshots';

    protected getTableName(): string {
        return 'publicStatsSnapshots';
    }

    /**
     * Writes a whole day of rows in ONE transaction: all of them or none. A row
     * that already exists for `(snapshot_date, scope, range_key)` is replaced, so
     * running the job twice on a day never duplicates.
     *
     * @param input.rows - The rows of one run (28 when complete)
     * @param input.tx - Optional transaction client
     * @returns How many rows were written
     */
    async upsertDay(input: {
        readonly rows: readonly InsertPublicStatsSnapshot[];
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        if (input.rows.length === 0) return 0;
        const db = this.getClient(input.tx);
        await db.transaction(async (trx) => {
            for (const row of input.rows) {
                await trx
                    .insert(publicStatsSnapshots)
                    .values(row)
                    .onConflictDoUpdate({
                        target: [
                            publicStatsSnapshots.snapshotDate,
                            publicStatsSnapshots.scope,
                            publicStatsSnapshots.rangeKey
                        ],
                        set: {
                            rangeFrom: row.rangeFrom,
                            rangeTo: row.rangeTo,
                            trackingMode: row.trackingMode,
                            trackingModeSince: row.trackingModeSince ?? null,
                            trackingModeHistory: row.trackingModeHistory,
                            metrics: row.metrics,
                            generatedAt: new Date()
                        }
                    });
            }
        });
        return input.rows.length;
    }

    /**
     * The rows (one per scope) of the most recent snapshot date of a range.
     * Empty when no snapshot exists for that range.
     *
     * @param input.range - Preset range key
     * @param input.tx - Optional transaction client
     */
    async findLatestByRange(input: {
        readonly range: PublicStatsRange;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsSnapshotRecord[]> {
        const db = this.getClient(input.tx);
        const newest = await db
            .select({ snapshotDate: publicStatsSnapshots.snapshotDate })
            .from(publicStatsSnapshots)
            .where(eq(publicStatsSnapshots.rangeKey, input.range))
            .orderBy(desc(publicStatsSnapshots.snapshotDate))
            .limit(1);
        const date = newest[0]?.snapshotDate;
        if (date === undefined) return [];
        return db
            .select()
            .from(publicStatsSnapshots)
            .where(
                and(
                    eq(publicStatsSnapshots.rangeKey, input.range),
                    eq(publicStatsSnapshots.snapshotDate, date)
                )
            );
    }

    /**
     * The most recent row of any scope and range, used to carry the tracking mode
     * history forward. `undefined` when the table is empty.
     *
     * @param input.tx - Optional transaction client
     */
    async findLatestRow(
        input: { readonly tx?: DrizzleClient } = {}
    ): Promise<PublicStatsSnapshotRecord | undefined> {
        const db = this.getClient(input.tx);
        const rows = await db
            .select()
            .from(publicStatsSnapshots)
            .orderBy(
                desc(publicStatsSnapshots.snapshotDate),
                desc(publicStatsSnapshots.generatedAt)
            )
            .limit(1);
        return rows[0];
    }

    /**
     * Deletes the rows of snapshot dates before a cut-off (the 35-day retention).
     *
     * @param input.beforeDate - `YYYY-MM-DD`; rows strictly older are deleted
     * @param input.tx - Optional transaction client
     * @returns How many rows were deleted
     */
    async purgeBefore(input: {
        readonly beforeDate: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const db = this.getClient(input.tx);
        const deleted = await db
            .delete(publicStatsSnapshots)
            .where(lt(publicStatsSnapshots.snapshotDate, input.beforeDate))
            .returning({ id: publicStatsSnapshots.id });
        return deleted.length;
    }
}
