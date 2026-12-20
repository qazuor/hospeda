import type { VenueBirthdayBenefitSnapshot } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    date,
    index,
    jsonb,
    pgTable,
    smallint,
    text,
    time,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { VenueReservationKindPgEnum, VenueReservationStatusPgEnum } from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { venues } from './venue.dbschema.ts';
import { venueBirthdayBenefits } from './venue_birthday_benefit.dbschema.ts';

/**
 * `venue_reservation` — a guest's request to sit at a venue on a night
 * (HOS-2275 section 6.2): a TABLE (food line) or a VIP spot (nightlife line)
 * for N people.
 *
 * ## One model, extended later
 *
 * Groups (HOS-2277), birthdays (HOS-2278), the QR entry pass (HOS-2276) and
 * the plans (HOS-2283) extend THIS row with optional columns, never with a
 * parallel table. Nothing here is shaped around a single stage: add a nullable
 * column, add its field to the schemas, done.
 *
 * ## What the dates mean
 *
 * `reservation_date` is the SERVICE date: the calendar day on which the night
 * STARTS, even when the night ends after midnight. `reservation_time` is the
 * arrival time the guest asked for, informative only (it is not a slot). The
 * arrival INSTANT is derived by the service in `America/Argentina/Buenos_Aires`
 * (`venue-reservation/time.ts`); a time after midnight on a wrapping shift
 * belongs to the NEXT calendar day of the same service date.
 *
 * ## Personal data
 *
 * `contact_name`, `contact_phone` and `note` are PII of a third party. They are
 * nullable ONLY so the retention cron can blank them 90 days after the service
 * date (`anonymized_at` is stamped in the same statement). The venue never sees
 * the guest's email, which lives on the account.
 *
 * ## Constraints
 *
 * Partial indexes live here (Drizzle expresses them). The CHECKs
 * (`party_size > 0`, `expires_at > requested_at`, the PII-or-anonymized
 * invariant) live in `migrations/extras/067-hos2275-venue-reservation.constraints.sql`.
 * The group and birthday CHECKs (HOS-2277, HOS-2278: token needs a group, a group is
 * 2 people or more, the birthday flag matches its snapshot) live in
 * `migrations/extras/068-hos2277-hos2278-group-birthday.constraints.sql`.
 * `birthday_benefit_id` is ON DELETE RESTRICT: the purge deletes reservations before the benefit.
 *
 * `venue_id` is ON DELETE RESTRICT: a venue with reservation history is never
 * hard-deleted from under it. The listing PURGE removes these rows explicitly
 * (`listing-purge.model.ts`) before it blanks the listing.
 */
export const venueReservations = pgTable(
    'venue_reservation',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The venue. Used by the panel and by the nightly capacity sum. */
        venueId: uuid('venue_id')
            .notNull()
            .references(() => venues.id, { onDelete: 'restrict' }),
        /** The guest's account. */
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        kind: VenueReservationKindPgEnum('kind').notNull(),
        /** SERVICE date of the night. */
        reservationDate: date('reservation_date').notNull(),
        /** Requested arrival time, `HH:MM`. Informative. */
        reservationTime: time('reservation_time').notNull(),
        /** People. `1..50` by Zod, `> 0` by CHECK. */
        partySize: smallint('party_size').notNull(),
        status: VenueReservationStatusPgEnum('status').notNull().default('REQUESTED'),
        /** PII. Null only once anonymized. */
        contactName: varchar('contact_name', { length: 120 }),
        /** PII, E.164. Null only once anonymized. */
        contactPhone: varchar('contact_phone', { length: 30 }),
        /** PII. The guest's single free note. */
        note: varchar('note', { length: 300 }),
        /** Readable code the guest shows at the door. Unique. */
        shortCode: varchar('short_code', { length: 8 }).notNull(),
        requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
        /** `min(requested_at + 24h, arrival - 1h)`. CHECK `> requested_at` (extras). */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        /** Who accepted or rejected. */
        decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
        /** Optional reason of a rejection or of a cancellation by the venue. */
        decisionNote: text('decision_note'),
        checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
        /** Set by the retention cron when it blanks the PII. */
        anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
        /** HOS-2277: the group's name; null for an ordinary reservation. Not PII. */
        groupName: varchar('group_name', { length: 80 }),
        /** HOS-2277: 32 hex chars, issued when a group reservation is CONFIRMED. Unique when set. */
        groupInviteToken: varchar('group_invite_token', { length: 32 }),
        /** HOS-2277: set when the organizer closes the invite link. */
        groupInviteClosedAt: timestamp('group_invite_closed_at', { withTimezone: true }),
        /** HOS-2278: the guest flagged the booking as a birthday (a notice to the venue). */
        isBirthday: boolean('is_birthday').notNull().default(false),
        /** HOS-2278: the benefit matched at request time. RESTRICT: the purge deletes reservations first. */
        birthdayBenefitId: uuid('birthday_benefit_id').references(() => venueBirthdayBenefits.id, {
            onDelete: 'restrict'
        }),
        /** HOS-2278: the benefit text copied at request time. Immutable afterwards. */
        birthdayBenefitSnapshot: jsonb(
            'birthday_benefit_snapshot'
        ).$type<VenueBirthdayBenefitSnapshot>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** The panel read and the nightly capacity sum. */
        venueReservation_venue_date_status_idx: index('venue_reservation_venue_date_status_idx').on(
            table.venueId,
            table.reservationDate,
            table.status
        ),
        /** "Mis reservas" and the pending cap per user. */
        venueReservation_user_status_idx: index('venue_reservation_user_status_idx').on(
            table.userId,
            table.status
        ),
        /** Stops the double click: one live request per guest, venue, date and time. */
        venueReservation_active_slot_uniq: uniqueIndex('venue_reservation_active_slot_uniq')
            .on(table.userId, table.venueId, table.reservationDate, table.reservationTime)
            .where(sql`status IN ('REQUESTED', 'CONFIRMED', 'CHECKED_IN') AND deleted_at IS NULL`),
        /** Backs the expiry cron: `status = 'REQUESTED' AND expires_at <= now()`. */
        venueReservation_expiry_idx: index('venue_reservation_expiry_idx')
            .on(table.status, table.expiresAt)
            .where(sql`status = 'REQUESTED'`),
        /** The short code is unique across the table. */
        venueReservation_shortCode_uniq: uniqueIndex('venue_reservation_short_code_uniq').on(
            table.shortCode
        ),
        /** Backs the retention cron: rows not anonymized yet, by service date. */
        venueReservation_retention_idx: index('venue_reservation_retention_idx')
            .on(table.reservationDate)
            .where(sql`anonymized_at IS NULL`),
        /** The public invite link resolves a group by its token. */
        venueReservation_groupInviteToken_uniq: uniqueIndex(
            'venue_reservation_group_invite_token_uniq'
        )
            .on(table.groupInviteToken)
            .where(sql`group_invite_token IS NOT NULL`)
    })
);

export const venueReservationsRelations = relations(venueReservations, ({ one }) => ({
    venue: one(venues, {
        fields: [venueReservations.venueId],
        references: [venues.id]
    }),
    user: one(users, {
        fields: [venueReservations.userId],
        references: [users.id]
    })
}));

/** Type-inferred insert type for venue_reservation rows. */
export type InsertVenueReservation = typeof venueReservations.$inferInsert;
/** Type-inferred select type for venue_reservation rows. */
export type SelectVenueReservation = typeof venueReservations.$inferSelect;
