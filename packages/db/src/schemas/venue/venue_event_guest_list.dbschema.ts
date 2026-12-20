import { VenueGuestEntryStatusEnum } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    date,
    index,
    integer,
    pgEnum,
    pgTable,
    smallint,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { enumToTuple } from '../../utils/enum-utils.ts';
import { users } from '../user/user.dbschema.ts';
import { venueEvents } from './venue_event.dbschema.ts';

/**
 * Lifecycle of a guest-list entry (HOS-2274). Values come from
 * `VenueGuestEntryStatusEnum` in `@repo/schemas`, the single source.
 */
export const VenueGuestEntryStatusPgEnum = pgEnum(
    'venue_guest_entry_status',
    enumToTuple(VenueGuestEntryStatusEnum)
);

/**
 * `venue_event_guest_list` — the guest list of ONE venue event (HOS-2274), 1 to 1
 * with `venue_events`.
 *
 * ## The foreign key is RESTRICT on purpose
 *
 * `event_id` references `venue_events` with `ON DELETE RESTRICT`: an event that
 * has a list cannot be removed by the database, and neither can the list rows
 * be dropped by a cascade. The owner decision (2026-11-18) is that a confirmed
 * entry is never deleted behind the guest's back: the venue cancels the list
 * first (the guests are emailed) and only then can the event go. The
 * past-events cron and the listing purge are written around this rule.
 *
 * ## What is NOT stored here
 *
 * No plan value. `capacity` is the number the venue CHOSE (people, per
 * occurrence date); the plan limit is compared at the route, so no column ever
 * holds a plan-plus-add-on sum that could overflow `integer`.
 *
 * CHECKs (`capacity > 0`, `max_companions` 0..10, `closes_before_start_minutes`
 * 0..1440) are in `migrations/extras/066-hos2274-venue-guest-list.constraints.sql`.
 */
export const venueEventGuestLists = pgTable(
    'venue_event_guest_list',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The event this list belongs to. RESTRICT: never a cascade over guests. */
        eventId: uuid('event_id')
            .notNull()
            .references(() => venueEvents.id, { onDelete: 'restrict' }),
        /** `false` once the venue closes the list before its hour. */
        isOpen: boolean('is_open').default(true).notNull(),
        /** People per occurrence date. `2147483647` = no cap. */
        capacity: integer('capacity').notNull(),
        /** Minutes before the occurrence start at which the list closes. `0` = at the start. */
        closesBeforeStartMinutes: integer('closes_before_start_minutes').default(0).notNull(),
        /** Companions one guest may add, 0 to 10. */
        maxCompanions: smallint('max_companions').default(3).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** One list per event. */
        venueEventGuestList_eventId_uniq: uniqueIndex('venueEventGuestList_eventId_uniq').on(
            table.eventId
        )
    })
);

/**
 * `venue_guest_list_entry` — one sign-up of a tourist on one DATE of a list
 * (HOS-2274). In a weekly event the same list holds one set of entries per date.
 *
 * ## PII
 *
 * `display_name` is a copy of the profile name taken at sign-up. The venue sees
 * it and the party size, NEVER the email (there is no email column). The
 * retention cron overwrites `display_name` and sets `anonymized_at` 90 days
 * after the occurrence date.
 *
 * The partial unique index below lets a guest sign up again only after the
 * previous entry for that date was cancelled or closed.
 */
export const venueGuestListEntries = pgTable(
    'venue_guest_list_entry',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The list. RESTRICT: entries are never cascaded away. */
        guestListId: uuid('guest_list_id')
            .notNull()
            .references(() => venueEventGuestLists.id, { onDelete: 'restrict' }),
        /** The concrete calendar day (local venue day), `YYYY-MM-DD`. */
        occurrenceDate: date('occurrence_date').notNull(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** Profile name copied at sign-up (PII, anonymized by retention). */
        displayName: varchar('display_name', { length: 120 }).notNull(),
        /** 1 plus companions. The capacity counts people, so it sums this. */
        partySize: smallint('party_size').notNull(),
        status: VenueGuestEntryStatusPgEnum('status').notNull().default('CONFIRMED'),
        /** Readable code shown at the door until the QR (HOS-2276). */
        shortCode: varchar('short_code', { length: 8 }).notNull(),
        checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
        /** Set by the retention cron when the PII was overwritten. */
        anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** Backs the capacity sum of one date of one list. */
        venueGuestListEntry_list_date_status_idx: index(
            'venueGuestListEntry_list_date_status_idx'
        ).on(table.guestListId, table.occurrenceDate, table.status),
        /** Backs "Mi cuenta": the entries of one user by status. */
        venueGuestListEntry_userId_status_idx: index('venueGuestListEntry_userId_status_idx').on(
            table.userId,
            table.status
        ),
        /** Backs the retention cron scan of not-yet-anonymized entries. */
        venueGuestListEntry_retention_idx: index('venueGuestListEntry_retention_idx')
            .on(table.occurrenceDate)
            .where(sql`anonymized_at IS NULL`),
        /** One live entry per (list, date, user): AC-6. */
        venueGuestListEntry_active_uniq: uniqueIndex('venueGuestListEntry_active_uniq')
            .on(table.guestListId, table.occurrenceDate, table.userId)
            .where(sql`status IN ('CONFIRMED', 'CHECKED_IN') AND deleted_at IS NULL`)
    })
);

export const venueEventGuestListsRelations = relations(venueEventGuestLists, ({ one, many }) => ({
    event: one(venueEvents, {
        fields: [venueEventGuestLists.eventId],
        references: [venueEvents.id]
    }),
    entries: many(venueGuestListEntries)
}));

export const venueGuestListEntriesRelations = relations(venueGuestListEntries, ({ one }) => ({
    guestList: one(venueEventGuestLists, {
        fields: [venueGuestListEntries.guestListId],
        references: [venueEventGuestLists.id]
    }),
    user: one(users, {
        fields: [venueGuestListEntries.userId],
        references: [users.id]
    })
}));

/** Select type of `venue_event_guest_list` rows. */
export type SelectVenueEventGuestList = typeof venueEventGuestLists.$inferSelect;
/** Insert type of `venue_event_guest_list` rows. */
export type InsertVenueEventGuestList = typeof venueEventGuestLists.$inferInsert;
/** Select type of `venue_guest_list_entry` rows. */
export type SelectVenueGuestListEntry = typeof venueGuestListEntries.$inferSelect;
/** Insert type of `venue_guest_list_entry` rows. */
export type InsertVenueGuestListEntry = typeof venueGuestListEntries.$inferInsert;
