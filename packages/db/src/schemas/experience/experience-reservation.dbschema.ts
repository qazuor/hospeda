import { EXPERIENCE_RESERVATION_STATUSES } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    index,
    pgEnum,
    pgTable,
    smallint,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { experienceDepartures } from './experience-departure.dbschema.ts';
import { experiences } from './experiences.dbschema.ts';

/** State of a departure reservation. */
export const experienceReservationStatus = pgEnum(
    'experience_reservation_status',
    EXPERIENCE_RESERVATION_STATUSES
);

/**
 * A traveller's request for seats on a departure (HOS-1040). Name, phone and note
 * are third-party PII, blanked by the retention cron 90 days after the outing.
 * CHECKs live in `migrations/extras/071`.
 */
export const experienceDepartureReservations = pgTable(
    'experience_departure_reservation',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        departureId: uuid('departure_id')
            .notNull()
            .references(() => experienceDepartures.id, { onDelete: 'restrict' }),
        experienceId: uuid('experience_id')
            .notNull()
            .references(() => experiences.id, { onDelete: 'restrict' }),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        partySize: smallint('party_size').notNull(),
        status: experienceReservationStatus('status').notNull().default('REQUESTED'),
        contactName: varchar('contact_name', { length: 120 }),
        contactPhone: varchar('contact_phone', { length: 30 }),
        note: varchar('note', { length: 300 }),
        shortCode: varchar('short_code', { length: 8 }).notNull(),
        requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
        decisionNote: text('decision_note'),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
        anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => [
        index('experience_reservation_departure_status_idx').on(table.departureId, table.status),
        index('experience_reservation_experience_status_idx').on(table.experienceId, table.status),
        index('experience_reservation_user_status_idx').on(table.userId, table.status),
        uniqueIndex('experience_reservation_live_uniq')
            .on(table.userId, table.departureId)
            .where(sql`status IN ('REQUESTED', 'CONFIRMED') AND deleted_at IS NULL`),
        uniqueIndex('experience_reservation_short_code_uniq').on(table.shortCode),
        index('experience_reservation_expiry_idx')
            .on(table.status, table.expiresAt)
            .where(sql`status = 'REQUESTED'`),
        index('experience_reservation_retention_idx')
            .on(table.departureId)
            .where(sql`anonymized_at IS NULL`)
    ]
);

/** Persisted reservation row. */
export type ExperienceReservationRow = typeof experienceDepartureReservations.$inferSelect;
