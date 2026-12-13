/**
 * @file entity_favorite_activity_monthly_rollup.dbschema.ts
 *
 * Calendar-month distinct-account counts of `entity_favorite_activity`, written
 * before the TTL purge destroys the rows (HOS-2187).
 *
 * A month's distinct count can NEVER be summed to answer a rolling window: an
 * account that saved in two months would count twice. Readers therefore answer
 * windows from the raw rows (the widest window is 90 days, inside the 120-day
 * retention) and use this table only for calendar-month history.
 */

import { date, index, integer, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { EntityTypePgEnum } from '../enums.dbschema.ts';

export const entityFavoriteActivityMonthlyRollups = pgTable(
    'entity_favorite_activity_monthly_rollups',
    {
        /** Surrogate PK. */
        id: uuid('id').primaryKey().defaultRandom(),
        /** Listing vertical. */
        entityType: EntityTypePgEnum('entity_type').notNull(),
        /** PK of the listing. Polymorphic, no FK. */
        entityId: uuid('entity_id').notNull(),
        /** First day of the calendar month in `MARKET_TIMEZONE`. A label, hence `date`. */
        month: date('month').notNull(),
        /** Distinct accounts that saved the listing in the month. */
        distinctAccounts: integer('distinct_accounts').notNull(),
        /** First save of the month, as observed. "Measured since" is the first event, not the month. */
        firstEventAt: timestamp('first_event_at', { withTimezone: true })
    },
    (table) => ({
        /** Idempotency key for the writer and read index for one listing's history. */
        entityFavoriteActivityMonthlyRollups_key_uq: uniqueIndex(
            'entityFavoriteActivityMonthlyRollups_key_uq'
        ).on(table.entityType, table.entityId, table.month),
        /** `rollUpMonth` clears and rewrites a whole month: `DELETE ... WHERE month = $1`. */
        entityFavoriteActivityMonthlyRollups_month_idx: index(
            'entityFavoriteActivityMonthlyRollups_month_idx'
        ).on(table.month)
    })
);

/** Row shape returned by SELECT queries. */
export type SelectEntityFavoriteActivityMonthlyRollup =
    typeof entityFavoriteActivityMonthlyRollups.$inferSelect;
