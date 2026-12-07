import { sql } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    pgTable,
    smallint,
    timestamp,
    unique,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { integrationClients } from './integration-client.dbschema.ts';
import { integrationEvents } from './integration-event.dbschema.ts';
import { integrationSqlList } from './integration-sql-list.ts';

/** States of one push delivery (HOS-2780 spec 7.6). */
export const INTEGRATION_DELIVERY_STATUSES = ['pending', 'delivered', 'failed', 'dead'] as const;

/** One state of {@link INTEGRATION_DELIVERY_STATUSES}. */
export type IntegrationDeliveryStatus = (typeof INTEGRATION_DELIVERY_STATUSES)[number];

/**
 * One event pushed to one client (HOS-2780 G-4, spec 7.6, 8.1). Same claim/lease
 * pattern as `email_outbox`. Deleting an event (retention) deletes its deliveries.
 *
 * `last_error` holds a class and a short message (`timeout`, `http_503`, ...), never
 * a response body: a body may echo personal data.
 */
export const integrationDeliveries = pgTable(
    'integration_delivery',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        clientId: uuid('client_id')
            .notNull()
            .references(() => integrationClients.id, { onDelete: 'restrict' }),
        eventId: uuid('event_id')
            .notNull()
            .references(() => integrationEvents.id, { onDelete: 'cascade' }),
        status: varchar('status', { length: 16 })
            .$type<IntegrationDeliveryStatus>()
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }),
        nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
        lockedUntil: timestamp('locked_until', { withTimezone: true }),
        lastHttpStatus: smallint('last_http_status'),
        lastError: varchar('last_error', { length: 200 }),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        integration_delivery_client_event_unique: unique(
            'integration_delivery_client_event_unique'
        ).on(table.clientId, table.eventId),
        integration_delivery_event_idx: index('integration_delivery_event_idx').on(table.eventId),
        integration_delivery_due_idx: index('integration_delivery_due_idx')
            .on(table.nextAttemptAt)
            .where(sql`${table.status} IN ('pending', 'failed')`),
        integration_delivery_status_check: check(
            'integration_delivery_status_check',
            sql`${table.status} IN (${integrationSqlList({ values: INTEGRATION_DELIVERY_STATUSES })})`
        ),
        integration_delivery_attempts_check: check(
            'integration_delivery_attempts_check',
            sql`${table.attempts} >= 0`
        )
    })
);

/** Insert shape of an `integration_delivery` row. */
export type InsertIntegrationDelivery = typeof integrationDeliveries.$inferInsert;
/** Select shape of an `integration_delivery` row. */
export type SelectIntegrationDelivery = typeof integrationDeliveries.$inferSelect;
