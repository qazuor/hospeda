/**
 * @file entity-interaction.model.ts
 *
 * Lean, standalone model for the `entity_interactions` append-only telemetry
 * table (HOS-2256). Same shape and reasoning as `PartnerLogoClickModel` and
 * `EntityViewModel`: no `BaseModelImpl`, because it would inherit `softDelete()`
 * and `update()` against columns this table intentionally omits.
 *
 * This spec only WRITES: insert, monthly rollup and purge. The aggregation
 * queries that read the data belong to HOS-2261 and are added to this file.
 *
 * @see packages/db/src/schemas/entity-interaction/entity_interaction.dbschema.ts
 * @see packages/db/src/models/partner/partner-logo-click.model.ts - the mould.
 */

import type { EntityInteractionKind, StoredInteractionEntityType } from '@repo/schemas';
import {
    CONTACT_INTERACTION_KINDS,
    EntityInteractionKindEnum,
    EntityTypeEnum
} from '@repo/schemas';
import { getLocalDayWindow, getLocalMonthWindow } from '@repo/utils';
import { type SQL, sql } from 'drizzle-orm';
import { getDb, withTransaction } from '../../client.ts';
import type {
    InsertEntityInteraction,
    SelectEntityInteraction
} from '../../schemas/entity-interaction/entity_interaction.dbschema.ts';
import { entityInteractions } from '../../schemas/entity-interaction/entity_interaction.dbschema.ts';
import { NIL_EVENT_ID_SQL } from '../../schemas/entity-interaction/entity_interaction_monthly_rollup.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { marketTimezoneSql } from '../../utils/drizzle-helpers.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** `kind` is one of the contact kinds: the filter of every contact total in this file. */
function isContactKindSql(): SQL {
    return sql`kind IN (${sql.join(
        CONTACT_INTERACTION_KINDS.map((kind) => sql`${kind}::entity_interaction_kind_enum`),
        sql`, `
    )})`;
}

/** Input to record a single interaction. */
export interface InsertInteractionInput {
    /** Entity type the interaction happened on. */
    readonly entityType: StoredInteractionEntityType;
    /** UUID of the entity. */
    readonly entityId: string;
    /** What the visitor did. */
    readonly kind: EntityInteractionKind;
    /** Venue event the interaction refers to, for event kinds only. */
    readonly eventId?: string | undefined;
    /** Unit group of a complex or hotel the interaction came from (HOS-55). */
    readonly unitGroupId?: string | undefined;
    /** Salted daily hash of the visitor fingerprint. Never a raw IP. */
    readonly visitorHash: string;
}

/** Input to purge interactions older than a threshold. */
export interface PurgeInteractionsOlderThanInput {
    /** Rows older than this many days AND already rolled up are hard-deleted. */
    readonly days: number;
    /** Optional instant (tests); defaults to the clock. */
    readonly now?: Date;
}

/** Aggregated interaction counts for one kind and optional event. */
export interface EntityInteractionClickStatsRow {
    readonly kind: EntityInteractionKind;
    readonly eventId: string | null;
    readonly unique: number;
    readonly total: number;
}

/** Click statistics for a single entity over a rolling window. */
export interface EntityClickStatsForEntity {
    readonly byKind: readonly EntityInteractionClickStatsRow[];
    /** Distinct 30-minute visitor buckets with at least one kind of click. */
    readonly visitsWithClick: number;
}

/** Contact-click aggregates of one listing over a rolling window of local days (HOS-2187). */
export interface EntityEngagementClickRows {
    /** Per-kind unique visitors and 30-minute-bucket totals. */
    readonly byKind: readonly {
        readonly kind: EntityInteractionKind;
        readonly unique: number;
        readonly total: number;
    }[];
    /** Deduplicated contact attempts per Argentina calendar day (sparse). */
    readonly daily: readonly { readonly date: string; readonly total: number }[];
}

/** Input to record one impression per event, deduplicated per visitor and local day (HOS-2265). */
export interface InsertEventImpressionsInput {
    /** Entity type of the listing (`VENUE`). */
    readonly entityType: StoredInteractionEntityType;
    /** UUID of the listing the events belong to. */
    readonly entityId: string;
    /** Event ids to record an impression for. Foreign ids are dropped by the venue filter. */
    readonly eventIds: readonly string[];
    /** Salted daily hash of the visitor fingerprint. */
    readonly visitorHash: string;
}

/** Input to record that a visitor opened one unit group of a listing (HOS-4128). */
export interface InsertUnitGroupViewInput {
    /** UUID of the accommodation the group belongs to. */
    readonly accommodationId: string;
    /** The group opened. One of another listing, or a deleted one, writes nothing. */
    readonly unitGroupId: string;
    /** Salted daily hash of the visitor fingerprint. */
    readonly visitorHash: string;
}

/** Aggregated `total`/`unique` for one event and one kind (HOS-2265). */
export interface EntityEventStatsRow {
    readonly eventId: string;
    readonly kind: EntityInteractionKind;
    readonly unique: number;
    readonly total: number;
}

/**
 * Standalone model for the `entity_interactions` telemetry table.
 *
 * All methods accept an optional `tx`; when omitted they use the singleton from `getDb()`.
 */
export class EntityInteractionModel {
    /** Returns the provided tx if available, otherwise the global db client. */
    private getClient(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Counts clicks by kind/event and distinct visits with any click for one entity.
     *
     * @param input - Entity identity and rolling window in days.
     * @param tx - Optional transaction client.
     * @returns Per-kind aggregates and distinct 30-minute visits with a click.
     * @throws {DbError} If either aggregation query fails.
     */
    async getClickStatsForEntity(
        input: {
            readonly entityType: StoredInteractionEntityType;
            readonly entityId: string;
            readonly windowDays: number;
        },
        tx?: DrizzleClient
    ): Promise<EntityClickStatsForEntity> {
        const db = this.getClient(tx);
        const windowStart = new Date(Date.now() - input.windowDays * 24 * 60 * 60 * 1000);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            windowDays: input.windowDays
        };

        try {
            const rows = await db.execute<
                {
                    kind: EntityInteractionKind;
                    eventId: string | null;
                    unique: string | number;
                    total: string | number;
                } & Record<string, unknown>
            >(sql`
                SELECT
                    kind,
                    event_id AS "eventId",
                    COUNT(DISTINCT visitor_hash)::int AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                    ))::int AS total
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND ${isContactKindSql()}
                  AND occurred_at > ${windowStart}
                GROUP BY kind, event_id
            `);
            const rawRows = rows.rows;
            const byKind = rawRows.map((row) => ({
                kind: row.kind,
                eventId: row.eventId,
                unique: Number(row.unique),
                total: Number(row.total)
            }));
            const visitRows = await db.execute<
                { visitsWithClick: string | number } & Record<string, unknown>
            >(sql`
                SELECT COUNT(DISTINCT (
                    visitor_hash,
                    FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                ))::int AS "visitsWithClick"
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND ${isContactKindSql()}
                  AND occurred_at > ${windowStart}
            `);
            const rawVisitRows = visitRows.rows;
            const visitsWithClick = Number(rawVisitRows[0]?.visitsWithClick ?? 0);

            try {
                logQuery('entityInteractions', 'getClickStatsForEntity', logContext, {
                    rowCount: byKind.length,
                    visitsWithClick
                });
            } catch {}

            return { byKind, visitsWithClick };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'getClickStatsForEntity', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'getClickStatsForEntity',
                logContext,
                err.message
            );
        }
    }

    /**
     * Contact attempts of one listing over the last `windowDays` Argentina
     * calendar days (today included), by kind and by day (HOS-2187).
     *
     * The window starts at a LOCAL midnight (`getLocalDayWindow`), the same rule
     * `entity_views` uses, so the clicks line up with the views of the same
     * period. Deduplication is the established one: one attempt per
     * (kind, visitor, 30-minute bucket). Only `CONTACT_INTERACTION_KINDS` count.
     *
     * @param input - Listing identity, window and an optional instant (tests).
     * @param tx - Optional transaction client.
     * @throws {DbError} If a query fails.
     */
    async getEngagementClickRows(
        input: {
            readonly entityType: StoredInteractionEntityType;
            readonly entityId: string;
            readonly windowDays: number;
            readonly now?: Date;
        },
        tx?: DrizzleClient
    ): Promise<EntityEngagementClickRows> {
        const db = this.getClient(tx);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            windowDays: input.windowDays
        };
        try {
            const { windowStart } = getLocalDayWindow({
                windowDays: input.windowDays,
                ...(input.now ? { now: input.now } : {})
            });
            const byKindRows = await db.execute<
                {
                    kind: EntityInteractionKind;
                    unique: string | number;
                    total: string | number;
                } & Record<string, unknown>
            >(sql`
                SELECT
                    kind,
                    COUNT(DISTINCT visitor_hash)::int AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                    ))::int AS total
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND ${isContactKindSql()}
                  AND occurred_at >= ${windowStart}
                GROUP BY kind
            `);
            const dailyRows = await db.execute<
                { date: string; total: string | number } & Record<string, unknown>
            >(sql`
                SELECT
                    to_char(DATE_TRUNC('day', occurred_at AT TIME ZONE ${marketTimezoneSql()}), 'YYYY-MM-DD') AS "date",
                    COUNT(DISTINCT (
                        kind,
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                    ))::int AS total
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND ${isContactKindSql()}
                  AND occurred_at >= ${windowStart}
                GROUP BY DATE_TRUNC('day', occurred_at AT TIME ZONE ${marketTimezoneSql()})
                ORDER BY "date" ASC
            `);
            try {
                logQuery('entityInteractions', 'getEngagementClickRows', logContext, {
                    kinds: byKindRows.rows.length
                });
            } catch {}
            return {
                byKind: byKindRows.rows.map((row) => ({
                    kind: row.kind,
                    unique: Number(row.unique),
                    total: Number(row.total)
                })),
                daily: dailyRows.rows.map((row) => ({ date: row.date, total: Number(row.total) }))
            };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'getEngagementClickRows', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'getEngagementClickRows',
                logContext,
                err.message
            );
        }
    }

    /**
     * First instant a contact interaction was recorded for the entity type: the
     * "measured since" date of the clicks. Looks at the rollup too, because the
     * raw rows of the first months may already be purged.
     *
     * @param input.entityType - Entity type (a vertical, or `HOST_TRADE`).
     * @param input.kind - Optional kind filter (the provider total uses its own kind).
     * @param tx - Optional transaction client.
     * @returns The earliest instant, or `null` when nothing was recorded yet.
     * @throws {DbError} If the query fails.
     */
    async getMeasurementStart(
        input: {
            readonly entityType: StoredInteractionEntityType;
            readonly kind?: EntityInteractionKind;
        },
        tx?: DrizzleClient
    ): Promise<Date | null> {
        const logContext = { entityType: input.entityType, kind: input.kind ?? null };
        try {
            const kindFilter = input.kind
                ? sql`AND kind = ${input.kind}::entity_interaction_kind_enum`
                : sql`AND ${isContactKindSql()}`;
            const rows = await this.getClient(tx).execute<
                { first: string | Date | null } & Record<string, unknown>
            >(sql`
                SELECT LEAST(
                    (SELECT MIN(occurred_at) FROM entity_interactions
                       WHERE entity_type = ${input.entityType}::entity_type_enum ${kindFilter}),
                    (SELECT MIN(COALESCE(first_event_at, month::timestamptz)) FROM entity_interaction_monthly_rollups
                       WHERE entity_type = ${input.entityType}::entity_type_enum ${kindFilter})
                ) AS "first"
            `);
            const first = rows.rows[0]?.first;
            return first ? new Date(first) : null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'getMeasurementStart', logContext, err);
            } catch {}
            throw new DbError('entityInteractions', 'getMeasurementStart', logContext, err.message);
        }
    }

    /**
     * Lifetime-to-date deduplicated contact attempts across a set of entities of
     * one kind (HOS-920), robust to the 120-day purge.
     *
     * Decided per (provider, month): a closed month that has a FINALIZED rollup
     * (written after the month closed) is taken from the rollup, any other month,
     * including one that only has a month-to-date snapshot, from its raw rows. So the total
     * neither jumps (a rolled month counted twice) nor drops (purged rows
     * forgotten) when the purge runs, whatever the rollup state of each
     * provider, including gaps and providers never rolled up.
     *
     * @param input - Entity type, kind, ids and an optional instant (tests).
     * @param tx - Optional transaction client.
     * @returns The total attempts.
     * @throws {DbError} If a query fails.
     */
    async getLifetimeContactTotal(
        input: {
            readonly entityType: StoredInteractionEntityType;
            readonly kind: EntityInteractionKind;
            readonly entityIds: readonly string[];
            readonly now?: Date;
        },
        tx?: DrizzleClient
    ): Promise<number> {
        if (input.entityIds.length === 0) return 0;
        const db = this.getClient(tx);
        const logContext = { entityType: input.entityType, entityCount: input.entityIds.length };
        try {
            const { monthLabel: currentMonthLabel } = getLocalMonthWindow({
                instant: input.now ?? new Date()
            });
            const idList = sql.join(
                input.entityIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );
            // Per (provider, month): the rollup when the month is closed and was
            // rolled up, else the raw rows of that very month. Deciding PER
            // PROVIDER AND MONTH (not by one global latest rolled month) keeps a
            // gap month, a provider with no rollup and a provider rolled later
            // than another from being dropped or double counted. Raw rows are
            // deduplicated per provider (entity_id is in the GROUP BY), never
            // across providers.
            const result = await db.execute<{ total: string | number } & Record<string, unknown>>(
                sql`
                WITH raw AS (
                    SELECT entity_id,
                           (DATE_TRUNC('month', occurred_at AT TIME ZONE ${marketTimezoneSql()}))::date AS month,
                           COUNT(DISTINCT (
                               visitor_hash,
                               FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                           ))::int AS total
                    FROM entity_interactions
                    WHERE entity_type = ${input.entityType}::entity_type_enum
                      AND kind = ${input.kind}::entity_interaction_kind_enum
                      AND entity_id IN (${idList})
                    GROUP BY entity_id, month
                ),
                rolled AS (
                    SELECT entity_id, month, SUM(total)::int AS total
                    FROM entity_interaction_monthly_rollups
                    WHERE entity_type = ${input.entityType}::entity_type_enum
                      AND kind = ${input.kind}::entity_interaction_kind_enum
                      AND entity_id IN (${idList})
                      AND month < ${currentMonthLabel}::date
                      -- FINAL rollups only: a month-to-date snapshot written before its
                      -- month closed undercounts, so that month is read from raw rows.
                      AND finalized_at IS NOT NULL
                    GROUP BY entity_id, month
                )
                SELECT COALESCE(SUM(COALESCE(rolled.total, raw.total)), 0)::int AS total
                FROM raw
                FULL OUTER JOIN rolled USING (entity_id, month)
            `
            );
            return Number(result.rows[0]?.total ?? 0);
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'getLifetimeContactTotal', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'getLifetimeContactTotal',
                logContext,
                err.message
            );
        }
    }

    /**
     * Appends a single interaction. No synchronous dedup (insert-always, like
     * `entity_views`); deduplication is applied at query time.
     *
     * @param input - The interaction to record.
     * @param tx - Optional transaction client.
     * @returns The inserted row.
     * @throws {DbError} If the database operation fails.
     */
    async insertInteraction(
        input: InsertInteractionInput,
        tx?: DrizzleClient
    ): Promise<SelectEntityInteraction> {
        const db = this.getClient(tx);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            kind: input.kind
        };

        try {
            const row: InsertEntityInteraction = {
                entityType: input.entityType,
                entityId: input.entityId,
                kind: input.kind,
                eventId: input.eventId ?? null,
                unitGroupId: input.unitGroupId ?? null,
                visitorHash: input.visitorHash
            };

            const [inserted] = await db.insert(entityInteractions).values(row).returning();

            if (!inserted) {
                throw new Error('Insert returned no row');
            }

            try {
                logQuery('entityInteractions', 'insertInteraction', logContext, {
                    id: inserted.id
                });
            } catch {}

            return inserted;
        } catch (error) {
            // The driver error embeds the bound values (the visitor hash or account key): never log or rethrow it.
            const err = toSafeDbError(error);
            try {
                logError('entityInteractions', 'insertInteraction', logContext, err);
            } catch {}
            throw new DbError('entityInteractions', 'insertInteraction', logContext, err.message);
        }
    }

    /**
     * Records one `EVENT_IMPRESSION` per event, deduplicated per (visitor, event,
     * Argentina calendar day) in ONE statement (HOS-2265).
     *
     * The visitor hash is salted daily, so "same `visitor_hash` + same event +
     * same local day" is one impression. The `NOT EXISTS` guard re-checks the
     * local day as well, so a row written just before midnight is not dropped by
     * a hash that has since rotated. Foreign ids never survive: the SELECT only
     * reads rows of `venue_events` whose `venue_id` is the entity.
     *
     * @param input - The listing, the event ids and the visitor hash.
     * @param tx - Optional transaction client.
     * @returns The number of rows inserted.
     * @throws {DbError} If the statement fails.
     */
    async insertEventImpressions(
        input: InsertEventImpressionsInput,
        tx?: DrizzleClient
    ): Promise<number> {
        if (input.eventIds.length === 0) return 0;
        const db = this.getClient(tx);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            eventCount: input.eventIds.length
        };
        try {
            const idList = sql.join(
                input.eventIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );
            const result = await db.execute(sql`
                INSERT INTO entity_interactions
                    (entity_type, entity_id, kind, event_id, visitor_hash, occurred_at)
                SELECT
                    ${input.entityType}::entity_type_enum,
                    ${input.entityId}::uuid,
                    ${EntityInteractionKindEnum.EVENT_IMPRESSION}::entity_interaction_kind_enum,
                    e.id,
                    ${input.visitorHash},
                    now()
                FROM venue_events e
                WHERE e.venue_id = ${input.entityId}::uuid
                  AND e.id IN (${idList})
                  AND NOT EXISTS (
                      SELECT 1
                      FROM entity_interactions ei
                      WHERE ei.entity_type = ${input.entityType}::entity_type_enum
                        AND ei.entity_id = ${input.entityId}::uuid
                        AND ei.kind = ${EntityInteractionKindEnum.EVENT_IMPRESSION}::entity_interaction_kind_enum
                        AND ei.event_id = e.id
                        AND ei.visitor_hash = ${input.visitorHash}
                        AND DATE_TRUNC('day', ei.occurred_at AT TIME ZONE ${marketTimezoneSql()})
                            = DATE_TRUNC('day', now() AT TIME ZONE ${marketTimezoneSql()})
                  )
            `);
            const written = (result as { rowCount?: number | null }).rowCount ?? 0;
            try {
                logQuery('entityInteractions', 'insertEventImpressions', logContext, { written });
            } catch {}
            return written;
        } catch (error) {
            const err = toSafeDbError(error);
            try {
                logError('entityInteractions', 'insertEventImpressions', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'insertEventImpressions',
                logContext,
                err.message
            );
        }
    }

    /**
     * Records one `UNIT_GROUP_VIEW`, deduplicated per (visitor, unit group,
     * Argentina calendar day) in ONE statement, like
     * {@link EntityInteractionModel.insertEventImpressions} (HOS-4128).
     *
     * @param input - The listing, the group and the visitor hash.
     * @param tx - Optional transaction client.
     * @returns The number of rows inserted: 0 or 1.
     * @throws {DbError} If the statement fails.
     */
    async insertUnitGroupView(
        input: InsertUnitGroupViewInput,
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, unitGroupId, visitorHash } = input;
        const logContext = { accommodationId, unitGroupId };
        try {
            const result = await this.getClient(tx).execute(sql`
                INSERT INTO entity_interactions
                    (entity_type, entity_id, kind, unit_group_id, visitor_hash, occurred_at)
                SELECT
                    ${EntityTypeEnum.ACCOMMODATION}::entity_type_enum,
                    g.accommodation_id,
                    ${EntityInteractionKindEnum.UNIT_GROUP_VIEW}::entity_interaction_kind_enum,
                    g.id,
                    ${visitorHash},
                    now()
                FROM accommodation_unit_group g
                WHERE g.id = ${unitGroupId}::uuid
                  AND g.accommodation_id = ${accommodationId}::uuid
                  AND g.deleted_at IS NULL
                  AND NOT EXISTS (
                      SELECT 1
                      FROM entity_interactions ei
                      WHERE ei.entity_type = ${EntityTypeEnum.ACCOMMODATION}::entity_type_enum
                        AND ei.entity_id = g.accommodation_id
                        AND ei.kind = ${EntityInteractionKindEnum.UNIT_GROUP_VIEW}::entity_interaction_kind_enum
                        AND ei.unit_group_id = g.id
                        AND ei.visitor_hash = ${visitorHash}
                        AND DATE_TRUNC('day', ei.occurred_at AT TIME ZONE ${marketTimezoneSql()})
                            = DATE_TRUNC('day', now() AT TIME ZONE ${marketTimezoneSql()})
                  )
            `);
            const written = (result as { rowCount?: number | null }).rowCount ?? 0;
            try {
                logQuery('entityInteractions', 'insertUnitGroupView', logContext, { written });
            } catch {}
            return written;
        } catch (error) {
            const err = toSafeDbError(error);
            try {
                logError('entityInteractions', 'insertUnitGroupView', logContext, err);
            } catch {}
            throw new DbError('entityInteractions', 'insertUnitGroupView', logContext, err.message);
        }
    }

    /**
     * Per-event, per-kind `total`/`unique` for the two event kinds over a
     * rolling window, for ONE venue (HOS-2265).
     *
     * `total` follows the established contact rule for `TICKET_CLICK` (distinct
     * visitor + 30-minute bucket, as in {@link EntityInteractionModel.getClickStatsForEntity});
     * `EVENT_IMPRESSION` counts its deduplicated rows (one per visitor-event-day,
     * guaranteed by the insert). `unique` is always `COUNT(DISTINCT visitor_hash)`.
     * The result is filtered by BOTH the entity id and the venue's own event ids,
     * so a received foreign id can never leak another venue's rows.
     *
     * @param input - The listing, its event ids and the rolling window in days.
     * @param tx - Optional transaction client.
     * @returns One row per (event, kind) with any rows in the window.
     * @throws {DbError} If a query fails.
     */
    async getEventStatsForVenue(
        input: {
            readonly entityType: StoredInteractionEntityType;
            readonly entityId: string;
            readonly eventIds: readonly string[];
            readonly windowDays: number;
        },
        tx?: DrizzleClient
    ): Promise<readonly EntityEventStatsRow[]> {
        if (input.eventIds.length === 0) return [];
        const db = this.getClient(tx);
        const windowStart = new Date(Date.now() - input.windowDays * 24 * 60 * 60 * 1000);
        const logContext = {
            entityType: input.entityType,
            entityId: input.entityId,
            windowDays: input.windowDays,
            eventCount: input.eventIds.length
        };
        try {
            const idList = sql.join(
                input.eventIds.map((id) => sql`${id}::uuid`),
                sql`, `
            );
            const ticketRows = await db.execute<
                { eventId: string; unique: string | number; total: string | number } & Record<
                    string,
                    unknown
                >
            >(sql`
                SELECT
                    event_id::text AS "eventId",
                    COUNT(DISTINCT visitor_hash)::int AS "unique",
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                    ))::int AS total
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND kind = ${EntityInteractionKindEnum.TICKET_CLICK}::entity_interaction_kind_enum
                  AND event_id IN (${idList})
                  AND occurred_at > ${windowStart}
                GROUP BY event_id
            `);
            const impressionRows = await db.execute<
                { eventId: string; unique: string | number; total: string | number } & Record<
                    string,
                    unknown
                >
            >(sql`
                SELECT
                    event_id::text AS "eventId",
                    COUNT(DISTINCT visitor_hash)::int AS "unique",
                    COUNT(*)::int AS total
                FROM entity_interactions
                WHERE entity_type = ${input.entityType}::entity_type_enum
                  AND entity_id = ${input.entityId}::uuid
                  AND kind = ${EntityInteractionKindEnum.EVENT_IMPRESSION}::entity_interaction_kind_enum
                  AND event_id IN (${idList})
                  AND occurred_at > ${windowStart}
                GROUP BY event_id
            `);
            const rows: EntityEventStatsRow[] = [
                ...ticketRows.rows.map((row) => ({
                    eventId: row.eventId,
                    kind: EntityInteractionKindEnum.TICKET_CLICK,
                    unique: Number(row.unique),
                    total: Number(row.total)
                })),
                ...impressionRows.rows.map((row) => ({
                    eventId: row.eventId,
                    kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                    unique: Number(row.unique),
                    total: Number(row.total)
                }))
            ];
            try {
                logQuery('entityInteractions', 'getEventStatsForVenue', logContext, {
                    rows: rows.length
                });
            } catch {}
            return rows;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'getEventStatsForVenue', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'getEventStatsForVenue',
                logContext,
                err.message
            );
        }
    }

    /**
     * Aggregates one calendar month of interactions into
     * `entity_interaction_monthly_rollups`, for every (entity, kind, event, unit
     * group) that has any.
     *
     * A `DELETE` of the month plus an `INSERT ... SELECT ... ON CONFLICT DO
     * UPDATE` in one transaction, so a re-run over a month whose source rows
     * still exist CORRECTS the stored totals instead of duplicating them (see
     * the comment on the DELETE for the deleted-event case). Month boundaries are resolved in TypeScript (local
     * midnights as UTC instants), never with `DATE_TRUNC ... AT TIME ZONE` in
     * SQL, for the two reasons documented in `PartnerLogoClickModel.rollUpMonth`
     * (the statement could not execute, and it was not sargable).
     *
     * `total` uses the same 30-minute bucket rule as the live views window.
     * The conflict target repeats the `coalesce(event_id, nil)` and
     * `coalesce(unit_group_id, nil)` expressions of the unique index, because a
     * plain unique index treats NULLs as distinct.
     *
     * Until U14.9 drops the older key (the same one without the unit group), two
     * unit groups, or a group and the listing, cannot hold the same (entity, kind,
     * event, month). Complexes and hotels must stay switched off until then.
     *
     * @param input.month - Any date inside the month to roll up.
     * @param tx - Optional transaction client.
     * @returns The number of rollup rows written or updated.
     * @throws {DbError} If the database operation fails.
     */
    async rollUpMonth(
        input: { readonly month: Date; readonly now?: Date },
        tx?: DrizzleClient
    ): Promise<number> {
        const { monthStart, nextMonthStart, monthLabel } = getLocalMonthWindow({
            instant: input.month
        });
        const logContext = { month: monthLabel };
        // FINALITY (HOS-2187): a rollup is only final when it was written AFTER its
        // month closed. The cron also writes the current month every day, a
        // month-to-date snapshot; stamping `finalized_at` only past the month's end
        // is what keeps readers and the purge from trusting that partial number.
        const writtenAt = input.now ?? new Date();
        const finalizedAt = writtenAt.getTime() >= nextMonthStart.getTime() ? writtenAt : null;

        try {
            const nilId = sql.raw(`'${NIL_EVENT_ID_SQL}'::uuid`);
            // One transaction: the month is cleared and rewritten as a unit, so a
            // reader never sees it half-written and a failure keeps the old rows.
            const result = await withTransaction(async (client) => {
                // WHY the DELETE. The unique key is (entity, kind, coalesce(event_id),
                // coalesce(unit_group_id), month).
                // When an event is deleted its raw rows become `event_id = NULL`
                // (FK `SET NULL`), so the next run would INSERT a (NULL, month) row
                // and leave the old (E, month) row standing: the month would count
                // those taps twice, forever. Clearing the month first makes the
                // rollup a pure function of the raw rows. This is only safe for a
                // month whose raw rows are all still retained, which is true of the
                // two months the cron rewrites (the horizon is 120 days).
                // Only NON-finalized rows are rewritten: a finalized row is the last
                // word of a month whose raw rows may already be purged, and rebuilding
                // it from whatever raw is left would shrink it.
                await client.execute(sql`
                    DELETE FROM entity_interaction_monthly_rollups
                    WHERE month = ${monthLabel}::date
                      AND finalized_at IS NULL
                `);
                return client.execute(sql`
                INSERT INTO entity_interaction_monthly_rollups
                    (entity_type, entity_id, kind, event_id, unit_group_id, month, total, unique_visitors, first_event_at, finalized_at)
                SELECT
                    entity_type,
                    entity_id,
                    kind,
                    event_id,
                    unit_group_id,
                    ${monthLabel}::date,
                    COUNT(DISTINCT (
                        visitor_hash,
                        FLOOR(EXTRACT(EPOCH FROM occurred_at) / 1800)
                    ))::int,
                    COUNT(DISTINCT visitor_hash)::int,
                    MIN(occurred_at),
                    ${finalizedAt}::timestamptz
                FROM entity_interactions ei
                WHERE ei.occurred_at >= ${monthStart}
                  AND ei.occurred_at < ${nextMonthStart}
                  AND NOT EXISTS (
                    SELECT 1 FROM entity_interaction_monthly_rollups f
                    WHERE f.entity_type = ei.entity_type
                      AND f.entity_id = ei.entity_id
                      AND f.kind = ei.kind
                      AND f.unit_group_id IS NOT DISTINCT FROM ei.unit_group_id
                      AND f.month = ${monthLabel}::date
                      AND f.finalized_at IS NOT NULL
                  )
                GROUP BY
                    entity_type, entity_id, kind, event_id, unit_group_id
                ON CONFLICT (
                    entity_type, entity_id, kind,
                    (coalesce(event_id, ${nilId})), (coalesce(unit_group_id, ${nilId})), month
                )
                DO UPDATE SET
                    total = EXCLUDED.total,
                    unique_visitors = EXCLUDED.unique_visitors,
                    first_event_at = EXCLUDED.first_event_at,
                    finalized_at = EXCLUDED.finalized_at
                WHERE entity_interaction_monthly_rollups.finalized_at IS NULL
            `);
            }, tx);

            const written = (result as { rowCount?: number | null }).rowCount ?? 0;

            try {
                logQuery('entityInteractions', 'rollUpMonth', logContext, { written });
            } catch {}

            return written;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'rollUpMonth', logContext, err);
            } catch {}
            throw new DbError('entityInteractions', 'rollUpMonth', logContext, err.message);
        }
    }

    /**
     * Hard-deletes rows older than `days` days whose calendar month is ALREADY
     * rolled up AND FINALIZED (written after the month closed), per (entity, kind,
     * unit group, month). A month-to-date snapshot does not count: purging against it would
     * make its undercount permanent.
     *
     * Called by the same TTL cron that purges `entity_views`: `visitor_hash` is
     * a fingerprint and must not be retained indefinitely. The monthly rollup
     * keeps the NUMBERS after the fingerprints are gone. Age alone is never
     * enough (HOS-2187): a row whose month has no rollup row yet is kept, so a
     * rollup cron that did not run cannot turn into lost history. The cost is
     * that such rows outlive the horizon until the rollup catches up.
     *
     * @param input.days - Retention threshold in days.
     * @param input.now - Optional instant (tests); defaults to the clock.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     * @throws {DbError} If the database operation fails.
     */
    async purgeOlderThan(
        input: PurgeInteractionsOlderThanInput,
        tx?: DrizzleClient
    ): Promise<number> {
        const { days } = input;
        const db = this.getClient(tx);
        const logContext = { days };

        try {
            const now = input.now ?? new Date();
            const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
            const { monthLabel: currentMonthLabel } = getLocalMonthWindow({ instant: now });

            const deleted = await db.execute<{ id: string } & Record<string, unknown>>(sql`
                DELETE FROM entity_interactions ei
                WHERE ei.occurred_at < ${cutoff}
                  AND EXISTS (
                    SELECT 1
                    FROM entity_interaction_monthly_rollups r
                    WHERE r.entity_type = ei.entity_type
                      AND r.entity_id = ei.entity_id
                      AND r.kind = ei.kind
                      AND r.unit_group_id IS NOT DISTINCT FROM ei.unit_group_id
                      AND r.month = (DATE_TRUNC('month', ei.occurred_at AT TIME ZONE ${marketTimezoneSql()}))::date
                      AND r.month < ${currentMonthLabel}::date
                      AND r.finalized_at IS NOT NULL
                  )
                RETURNING ei.id
            `);

            try {
                logQuery('entityInteractions', 'purgeOlderThan', logContext, {
                    deleted: deleted.rows.length
                });
            } catch {}

            return deleted.rows.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'purgeOlderThan', logContext, err);
            } catch {}
            throw new DbError('entityInteractions', 'purgeOlderThan', logContext, err.message);
        }
    }

    /**
     * Calendar months, already closed, that still have raw rows without a
     * FINALIZED rollup (HOS-2187 catch-up). The rollup cron finalizes every one of
     * them, not just the previous month, so a cron that was down for days cannot
     * leave history that only age (the ceiling purge) would ever remove.
     *
     * @param input.now - Optional instant (tests); defaults to the clock.
     * @param tx - Optional transaction client.
     * @returns One noon-UTC anchor date per month, oldest first (feed it to `rollUpMonth`).
     * @throws {DbError} If the query fails.
     */
    async listUnfinalizedClosedMonths(
        input: { readonly now?: Date } = {},
        tx?: DrizzleClient
    ): Promise<Date[]> {
        const logContext = {};
        try {
            const { monthStart: currentMonthStart } = getLocalMonthWindow({
                instant: input.now ?? new Date()
            });
            const rows = await this.getClient(tx).execute<
                { month: string } & Record<string, unknown>
            >(sql`
                SELECT DISTINCT to_char(
                    (DATE_TRUNC('month', ei.occurred_at AT TIME ZONE ${marketTimezoneSql()}))::date,
                    'YYYY-MM-DD'
                ) AS month
                FROM entity_interactions ei
                WHERE ei.occurred_at < ${currentMonthStart}
                  AND NOT EXISTS (
                    SELECT 1 FROM entity_interaction_monthly_rollups r
                    WHERE r.entity_type = ei.entity_type
                      AND r.entity_id = ei.entity_id
                      AND r.kind = ei.kind
                      AND r.unit_group_id IS NOT DISTINCT FROM ei.unit_group_id
                      AND r.month = (DATE_TRUNC('month', ei.occurred_at AT TIME ZONE ${marketTimezoneSql()}))::date
                      AND r.finalized_at IS NOT NULL
                  )
                ORDER BY month ASC
            `);
            return rows.rows.map((row) => new Date(`${row.month}T12:00:00.000Z`));
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'listUnfinalizedClosedMonths', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'listUnfinalizedClosedMonths',
                logContext,
                err.message
            );
        }
    }

    /**
     * The retention CEILING (HOS-2187): hard-deletes every row older than `days`
     * days whatever its rollup state. Run it AFTER the last attempt to finalize the
     * months (`listUnfinalizedClosedMonths` + `rollUpMonth`) and after
     * {@link EntityInteractionModel.purgeOlderThan}; what it still finds is a row
     * that could not be rolled up, deleted because the documented 120-day ceiling
     * on `visitor_hash` wins over completeness. The caller must report the count.
     *
     * @param input.days - Retention ceiling in days.
     * @param input.now - Optional instant (tests); defaults to the clock.
     * @param tx - Optional transaction client.
     * @returns The number of UNROLLED rows deleted.
     * @throws {DbError} If the delete fails.
     */
    async purgeExpiredUnrolled(
        input: { readonly days: number; readonly now?: Date },
        tx?: DrizzleClient
    ): Promise<number> {
        const logContext = { days: input.days };
        try {
            const now = input.now ?? new Date();
            const cutoff = new Date(now.getTime() - input.days * 24 * 60 * 60 * 1000);
            const deleted = await this.getClient(tx).execute<
                { id: string } & Record<string, unknown>
            >(sql`DELETE FROM entity_interactions WHERE occurred_at < ${cutoff} RETURNING id`);
            return deleted.rows.length;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            try {
                logError('entityInteractions', 'purgeExpiredUnrolled', logContext, err);
            } catch {}
            throw new DbError(
                'entityInteractions',
                'purgeExpiredUnrolled',
                logContext,
                err.message
            );
        }
    }
}

/** Singleton instance of EntityInteractionModel for use across the application. */
export const entityInteractionModel = new EntityInteractionModel();
