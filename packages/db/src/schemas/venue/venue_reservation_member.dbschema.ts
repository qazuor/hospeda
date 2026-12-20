import { relations, sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { VenueReservationMemberStatusPgEnum } from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { venueReservations } from './venue_reservation.dbschema.ts';

/**
 * `venue_reservation_member` — an account that confirmed it is going to a named
 * group reservation (HOS-2277). The organizer is NOT a member: they own the
 * reservation and count inside its `party_size`, so a group of N seats holds at most
 * `N - 1` CONFIRMED members.
 *
 * A member has no pass of their own (owner decision D3): the row only records the
 * confirmation. `display_name` is a copy of the profile name taken at join time. It is
 * PII, so the 90-day anonymization blanks it in the same statement that blanks the
 * reservation (`VenueReservationModel.anonymizeOverdue`) and stamps `anonymized_at`.
 *
 * ## Why ON DELETE CASCADE on the reservation
 *
 * The listing PURGE deletes `venue_reservation` rows explicitly; the members go with
 * them, so the purge never has to know this table. A member hangs from the RESERVATION,
 * not from the listing, so it has no FK to `venues`.
 *
 * ## Concurrency
 *
 * The join takes `SELECT ... FOR UPDATE` on the reservation row, counts CONFIRMED
 * members and inserts, in one transaction. The partial unique index below is the last
 * line of defence against the same account joining twice.
 */
export const venueReservationMembers = pgTable(
    'venue_reservation_member',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        reservationId: uuid('reservation_id')
            .notNull()
            .references(() => venueReservations.id, { onDelete: 'cascade' }),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** PII copy of the profile name. Null only once anonymized. */
        displayName: varchar('display_name', { length: 120 }),
        status: VenueReservationMemberStatusPgEnum('status').notNull().default('CONFIRMED'),
        joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
        leftAt: timestamp('left_at', { withTimezone: true }),
        /** Set by the retention cron when it blanks `display_name`. */
        anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** One live confirmation per account and group. */
        venueReservationMember_active_uniq: uniqueIndex('venue_reservation_member_active_uniq')
            .on(table.reservationId, table.userId)
            .where(sql`status = 'CONFIRMED' AND deleted_at IS NULL`),
        /** The seat count and the member list of a group. */
        venueReservationMember_reservation_status_idx: index(
            'venue_reservation_member_reservation_status_idx'
        ).on(table.reservationId, table.status),
        /** "Grupos a los que me sumé". */
        venueReservationMember_user_status_idx: index(
            'venue_reservation_member_user_status_idx'
        ).on(table.userId, table.status)
    })
);

export const venueReservationMembersRelations = relations(venueReservationMembers, ({ one }) => ({
    reservation: one(venueReservations, {
        fields: [venueReservationMembers.reservationId],
        references: [venueReservations.id]
    }),
    user: one(users, {
        fields: [venueReservationMembers.userId],
        references: [users.id]
    })
}));

/** Type-inferred insert type for venue_reservation_member rows. */
export type InsertVenueReservationMember = typeof venueReservationMembers.$inferInsert;
/** Type-inferred select type for venue_reservation_member rows. */
export type SelectVenueReservationMember = typeof venueReservationMembers.$inferSelect;
