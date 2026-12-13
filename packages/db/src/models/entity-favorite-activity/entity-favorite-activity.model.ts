/**
 * @file entity-favorite-activity.model.ts
 *
 * Lean, standalone model for the append-only `entity_favorite_activity` table
 * (HOS-2187): insert, the owner-facing window aggregation, the monthly rollup
 * and the TTL purge. Same shape as `EntityInteractionModel`.
 *
 * @see packages/db/src/schemas/entity-favorite-activity/entity_favorite_activity.dbschema.ts
 */

import { getLocalDayWindow, getLocalMonthWindow } from '@repo/utils';
import { lt, sql } from 'drizzle-orm';
import { getDb, withTransaction } from '../../client.ts';
import { entityFavoriteActivity } from '../../schemas/entity-favorite-activity/entity_favorite_activity.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { marketTimezoneSql } from '../../utils/drizzle-helpers.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** Entity types a favorite can be recorded for. */
export type FavoriteActivityEntityType = 'ACCOMMODATION' | 'VENUE' | 'EXPERIENCE';

/** Input to record one successful save. */
export interface InsertFavoriteActivityInput {
    readonly entityType: FavoriteActivityEntityType;
    readonly entityId: string;
    /** Pseudonymous account key (never the user id). */
    readonly accountKey: string;
}

/** Favorite activity of one listing over a rolling window of local days. */
export interface FavoriteActivityWindowStats {
    /** Distinct accounts that saved the listing in the window. */
    readonly periodSaves: number;
    /** Distinct accounts per Argentina calendar day (sparse). */
    readonly daily: readonly { readonly date: string; readonly total: number }[];
}

/**
 * Standalone model for the `entity_favorite_activity` telemetry table.
 *
 * All methods accept an optional `tx`; when omitted they use the singleton from `getDb()`.
 */
export class EntityFavoriteActivityModel {
    private getClient(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Appends one save. Pass the SAME `tx` as the bookmark write so the two
     * commit or roll back together.
     *
     * @param input - The save to record.
     * @param tx - Optional transaction client.
     * @throws {DbError} If the insert fails.
     */
    async insertActivity(input: InsertFavoriteActivityInput, tx?: DrizzleClient): Promise<void> {
        const logContext = { entityType: input.entityType, entityId: input.entityId };
        try {
            await this.getClient(tx).insert(entityFavoriteActivity).values({
                entityType: input.entityType,
                entityId: input.entityId,
                accountKey: input.accountKey
            });
        } catch (error) {
            // The driver error embeds the bound values (the account key): never log or rethrow it.
            const err = toSafeDbError(error);
            try {
                logError('entityFavoriteActivity', 'insertActivity', logContext, err);
            } catch {}
            throw new DbError('entityFavoriteActivity', 'insertActivity', logContext, err.message);
        }
    }

    /**
     * Distinct accounts that saved one listing in the last `windowDays` Argentina
     * calendar days (today included), in total and per day.
     *
     * The total is a DISTINCT over the whole window, never the sum of the days:
     * an account that saved on two days counts once.
     *
     * @param input - Listing identity and window.
     * @param tx - Optional transaction client.
     * @throws {DbError} If a query fails.
     */
    async getWindowStats(
        input: {
            readonly entityType: FavoriteActivityEntityType;
            readonly entityId: string;
            readonly windowDays: number;
            readonly now?: Date;
        },
        tx?: DrizzleClient
    ): Promise<FavoriteActivityWindowStats> {
        const db = this.getClient(tx);
        const logContext = { entityId: input.entityId, windowDays: input.windowDays };
        try {
            const { windowStart } = getLocalDayWindow({
                windowDays: input.windowDays,
                ...(input.now ? { now: input.now } : {})
            });
            const totalRows = await db.execute<
                { total: string | number } & Record<string, unknown>
            >(
                sql`
                    SELECT COUNT(DISTINCT account_key)::int AS total
                    FROM entity_favorite_activity
                    WHERE entity_type = ${input.entityType}::entity_type_enum
                      AND entity_id = ${input.entityId}::uuid
                      AND occurred_at >= ${windowStart}
                `
            );
            const dailyRows = await db.execute<
                { date: string; total: string | number } & Record<string, unknown>
            >(sql`
                SELECT
                    to_char(DATE_TRUNC('day', occurred_at AT TIME ZONE ${marketTimezoneSql()}), 'YYYY-MM-DD') AS "date",
                    COUNT(DISTINCT account_key)::int AS "total"
                FROM entity_favorite_activity
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND occurred_at >= ${windowStart}
                GROUP BY DATE_TRUNC('day', occurred_at AT TIME ZONE ${marketTimezoneSql()})
                ORDER BY "date" ASC
            `);
            try {
                logQuery('entityFavoriteActivity', 'getWindowStats', logContext, {});
            } catch {}
            return {
                periodSaves: Number(totalRows.rows[0]?.total ?? 0),
                daily: dailyRows.rows.map((row) => ({ date: row.date, total: Number(row.total) }))
            };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityFavoriteActivity', 'getWindowStats', logContext, err);
            } catch {}
            throw new DbError('entityFavoriteActivity', 'getWindowStats', logContext, err.message);
        }
    }

    /**
     * First instant a favorite was recorded for any listing of the vertical, the
     * "measured since" date: a day before it is "not measured", not zero.
     *
     * @param input.entityType - Listing vertical.
     * @param tx - Optional transaction client.
     * @returns The earliest instant, or `null` when nothing was recorded yet.
     * @throws {DbError} If the query fails.
     */
    async getMeasurementStart(
        input: { readonly entityType: FavoriteActivityEntityType },
        tx?: DrizzleClient
    ): Promise<Date | null> {
        const logContext = { entityType: input.entityType };
        try {
            const rows = await this.getClient(tx).execute<
                { first: string | Date | null } & Record<string, unknown>
            >(sql`
                SELECT LEAST(
                    (SELECT MIN(occurred_at) FROM entity_favorite_activity
                       WHERE entity_type = ${input.entityType}::entity_type_enum),
                    (SELECT MIN(COALESCE(first_event_at, month::timestamptz)) FROM entity_favorite_activity_monthly_rollups
                       WHERE entity_type = ${input.entityType}::entity_type_enum)
                ) AS "first"
            `);
            const first = rows.rows[0]?.first;
            return first ? new Date(first) : null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityFavoriteActivity', 'getMeasurementStart', logContext, err);
            } catch {}
            throw new DbError(
                'entityFavoriteActivity',
                'getMeasurementStart',
                logContext,
                err.message
            );
        }
    }

    /**
     * Rewrites one calendar month of distinct-account counts into
     * `entity_favorite_activity_monthly_rollups` (DELETE + INSERT in one
     * transaction, so a re-run corrects the month instead of duplicating it).
     *
     * @param input.month - Any date inside the month to roll up.
     * @param tx - Optional transaction client.
     * @returns The number of rollup rows written.
     * @throws {DbError} If the database operation fails.
     */
    async rollUpMonth(input: { readonly month: Date }, tx?: DrizzleClient): Promise<number> {
        const { monthStart, nextMonthStart, monthLabel } = getLocalMonthWindow({
            instant: input.month
        });
        const logContext = { month: monthLabel };
        try {
            const result = await withTransaction(async (client) => {
                await client.execute(sql`
                    DELETE FROM entity_favorite_activity_monthly_rollups
                    WHERE month = ${monthLabel}::date
                `);
                return client.execute(sql`
                    INSERT INTO entity_favorite_activity_monthly_rollups
                        (entity_type, entity_id, month, distinct_accounts, first_event_at)
                    SELECT entity_type, entity_id, ${monthLabel}::date,
                           COUNT(DISTINCT account_key)::int,
                           MIN(occurred_at)
                    FROM entity_favorite_activity
                    WHERE occurred_at >= ${monthStart}
                      AND occurred_at < ${nextMonthStart}
                    GROUP BY entity_type, entity_id
                `);
            }, tx);
            return (result as { rowCount?: number | null }).rowCount ?? 0;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityFavoriteActivity', 'rollUpMonth', logContext, err);
            } catch {}
            throw new DbError('entityFavoriteActivity', 'rollUpMonth', logContext, err.message);
        }
    }

    /**
     * Hard-deletes rows older than `days` days. The monthly rollup keeps the
     * numbers after the account keys are gone.
     *
     * @param input.days - Retention threshold in days.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     * @throws {DbError} If the database operation fails.
     */
    async purgeOlderThan(input: { readonly days: number }, tx?: DrizzleClient): Promise<number> {
        const logContext = { days: input.days };
        try {
            const cutoff = new Date(Date.now() - input.days * 24 * 60 * 60 * 1000);
            const deleted = await this.getClient(tx)
                .delete(entityFavoriteActivity)
                .where(lt(entityFavoriteActivity.occurredAt, cutoff))
                .returning({ id: entityFavoriteActivity.id });
            return deleted.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityFavoriteActivity', 'purgeOlderThan', logContext, err);
            } catch {}
            throw new DbError('entityFavoriteActivity', 'purgeOlderThan', logContext, err.message);
        }
    }
}

/** Singleton instance of EntityFavoriteActivityModel. */
export const entityFavoriteActivityModel = new EntityFavoriteActivityModel();
