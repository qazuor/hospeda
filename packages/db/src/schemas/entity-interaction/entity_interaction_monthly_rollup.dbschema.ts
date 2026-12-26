/**
 * @file entity_interaction_monthly_rollup.dbschema.ts
 *
 * Monthly aggregate of `entity_interactions`, written before the TTL purge
 * destroys the rows it summarises (HOS-2256 OQ-6).
 *
 * One row per (entity, kind, event, month). `event_id` is NULL for kinds that
 * carry no event AND for rows whose event was deleted (the FK of the source
 * table is `SET NULL`), so a venue's total for a kind is the SUM over every row
 * of that (entity, kind, month).
 *
 * `event_id` has NO foreign key here on purpose: the rollup is history, and an
 * event deleted later must not rewrite it (a `SET NULL` here would also collide
 * with the venue-wide row on the unique key below).
 *
 * The unique key needs an expression because Postgres treats NULLs as distinct
 * in a plain unique index: `coalesce(event_id, <nil uuid>)` makes "no event" a
 * single value, so a re-run corrects a month instead of duplicating it.
 *
 * `unit_group_id` (HOS-55) follows the same two rules: no foreign key, so that a
 * deleted group does not lower the totals (AC-13.6), and a `coalesce` in the key.
 * Nobody writes it yet: `rollUpMonth` groups without it. Whoever starts writing
 * it on `entity_interactions` must add it to that SELECT, GROUP BY and conflict
 * target together, or the groups of a month would be added into one row.
 *
 * DO NOT MERGE INTO `entity_view_monthly_rollups` (see the long argument in
 * `partner_logo_click_monthly_rollup.dbschema.ts`): two metrics sharing a table
 * fail open.
 */
import { sql } from 'drizzle-orm';
import { date, index, integer, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { EntityInteractionKindPgEnum, EntityTypePgEnum } from '../enums.dbschema.ts';

/** The "no event" (and "no unit group") sentinel used inside the unique-key expressions. */
export const NIL_EVENT_ID_SQL = '00000000-0000-0000-0000-000000000000';

export const entityInteractionMonthlyRollups = pgTable(
    'entity_interaction_monthly_rollups',
    {
        /** Surrogate PK. */
        id: uuid('id').primaryKey().defaultRandom(),
        /** Entity type the aggregate belongs to. */
        entityType: EntityTypePgEnum('entity_type').notNull(),
        /** PK of the entity. Polymorphic, no FK. */
        entityId: uuid('entity_id').notNull(),
        /** Interaction kind. */
        kind: EntityInteractionKindPgEnum('kind').notNull(),
        /** Venue event, or NULL (see file header). No FK by design. */
        eventId: uuid('event_id'),
        /** Unit group (HOS-55), or NULL (see file header). No FK by design. */
        unitGroupId: uuid('unit_group_id'),
        /** First day of the calendar month in `MARKET_TIMEZONE`. A label, hence `date`. */
        month: date('month').notNull(),
        /** Deduplicated total (same 30-minute bucket rule as the live window). */
        total: integer('total').notNull(),
        /** Distinct visitor fingerprints in the month. */
        uniqueVisitors: integer('unique_visitors').notNull(),
        /**
         * First interaction of the month, as observed (HOS-2187). "Measured since"
         * must be the first EVENT, not the first day of the month it fell in.
         * Nullable: rows written before this column existed fall back to the month.
         */
        firstEventAt: timestamp('first_event_at', { withTimezone: true }),
        /**
         * When the row was written AFTER its month closed (HOS-2187). NULL is a
         * month-to-date snapshot: readers and the purge ignore it and use the raw
         * rows. Rows that predate this column are NULL until the catch-up cron
         * re-finalizes their month.
         */
        finalizedAt: timestamp('finalized_at', { withTimezone: true })
    },
    (table) => ({
        /** Idempotency key for the writer and read index for one entity's history. */
        entityInteractionMonthlyRollups_key_uq: uniqueIndex(
            'entityInteractionMonthlyRollups_key_uq'
        ).on(
            table.entityType,
            table.entityId,
            table.kind,
            sql`coalesce(${table.eventId}, ${sql.raw(`'${NIL_EVENT_ID_SQL}'::uuid`)})`,
            table.month
        ),
        /**
         * HOS-55: the same key per unit group. It lives next to the old one, which
         * `rollUpMonth` still names in its `ON CONFLICT`; the old one goes in U14.9.
         */
        entityInteractionMonthlyRollups_unitGroup_key_uq: uniqueIndex(
            'entityInteractionMonthlyRollups_unitGroup_key_uq'
        ).on(
            table.entityType,
            table.entityId,
            table.kind,
            sql`coalesce(${table.eventId}, ${sql.raw(`'${NIL_EVENT_ID_SQL}'::uuid`)})`,
            sql`coalesce(${table.unitGroupId}, ${sql.raw(`'${NIL_EVENT_ID_SQL}'::uuid`)})`,
            table.month
        ),
        /** `rollUpMonth` clears and rewrites a whole month: `DELETE ... WHERE month = $1`. */
        entityInteractionMonthlyRollups_month_idx: index(
            'entityInteractionMonthlyRollups_month_idx'
        ).on(table.month)
    })
);

/** Row shape returned by SELECT queries. */
export type SelectEntityInteractionMonthlyRollup =
    typeof entityInteractionMonthlyRollups.$inferSelect;

/** Row shape expected by INSERT statements. */
export type InsertEntityInteractionMonthlyRollup =
    typeof entityInteractionMonthlyRollups.$inferInsert;
