import { relations } from 'drizzle-orm';
import { boolean, integer, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { venues } from './venue.dbschema.ts';

/**
 * `venue_reservation_setting` — the reservation configuration of ONE venue
 * (HOS-2275 section 6.2), 1 to 1 with the listing.
 *
 * `total_capacity` is the whole capacity model of this stage: how many PEOPLE
 * the venue seats per night, one integer. There are no table types, no
 * time-slot quantities and no floor plan (those are HOS-2295). Availability of
 * a night is `total_capacity - SUM(party_size)` over the active reservations
 * of that night.
 *
 * ## Why this row is also the lock
 *
 * `request` runs `SELECT ... FOR UPDATE` on this row before it sums the night.
 * Two concurrent requests for the same venue therefore queue on it, which is
 * what stops the capacity from being oversold. A venue with no setting row has
 * not configured reservations and cannot receive any.
 *
 * ## Constraints in the extras carril
 *
 * `total_capacity BETWEEN 1 AND 5000` is a CHECK, hand-written in
 * `migrations/extras/067-hos2275-venue-reservation.constraints.sql`.
 *
 * The row hangs from the listing (FK to `venues`, ON DELETE CASCADE) and has a
 * PURGED row in `scripts/guards/purged-closed-list.json`.
 */
export const venueReservationSettings = pgTable(
    'venue_reservation_setting',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** FK to the owning listing. One setting per venue (unique index below). */
        venueId: uuid('venue_id')
            .notNull()
            .references(() => venues.id, { onDelete: 'cascade' }),
        /** People per night. CHECK `1..5000` (extras). */
        totalCapacity: integer('total_capacity').notNull(),
        /** The venue can pause reservations without losing its configuration. */
        isEnabled: boolean('is_enabled').notNull().default(true),
        /** HOS-2277: whether the venue accepts named group reservations. Off by default. */
        allowsGroups: boolean('allows_groups').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        venueReservationSetting_venueId_uniq: uniqueIndex(
            'venue_reservation_setting_venue_id_uniq'
        ).on(table.venueId)
    })
);

export const venueReservationSettingsRelations = relations(venueReservationSettings, ({ one }) => ({
    venue: one(venues, {
        fields: [venueReservationSettings.venueId],
        references: [venues.id]
    })
}));

/** Type-inferred insert type for venue_reservation_setting rows. */
export type InsertVenueReservationSetting = typeof venueReservationSettings.$inferInsert;
/** Type-inferred select type for venue_reservation_setting rows. */
export type SelectVenueReservationSetting = typeof venueReservationSettings.$inferSelect;
