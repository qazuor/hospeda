import { relations, sql } from 'drizzle-orm';
import { date, index, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { venues } from './venue.dbschema.ts';
import { venueEvents } from './venue_event.dbschema.ts';

/**
 * `venue_follow` — a tourist follows a venue to hear about its new events
 * (HOS-2266).
 *
 * ## Why its own table and not a bookmark
 *
 * A favourite (`user_bookmarks`) means "I like this" and feeds the public
 * "most saved" count. Following means "email me", an explicit consent that is
 * easy to withdraw. Mixing them would inflate the public count and make
 * un-favouriting silently switch mails off (owner decision D9, 2026-12-18).
 *
 * ## Lifecycle
 *
 * Soft delete (`deleted_at`). Following again reactivates the closed row, so the
 * partial unique index only ever sees one live row per `(user, venue)`. The rows
 * of a venue whose plan loses `venue_event_notifications` SURVIVE: the gate is
 * read when a notice is sent, never by deleting rows.
 *
 * There is no email and no locale here: both are read from the user when a
 * notice is queued.
 */
export const venueFollows = pgTable(
    'venue_follow',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        venueId: uuid('venue_id')
            .notNull()
            .references(() => venues.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** One live follow per (user, venue). */
        venueFollow_active_uniq: uniqueIndex('venueFollow_active_uniq')
            .on(table.userId, table.venueId)
            .where(sql`deleted_at IS NULL`),
        /** Backs the follower count and the audience scan of one venue. */
        venueFollow_venueId_idx: index('venueFollow_venueId_idx').on(table.venueId),
        /** Backs "Mi cuenta": the follows of one user. */
        venueFollow_userId_idx: index('venueFollow_userId_idx').on(table.userId)
    })
);

/**
 * `venue_event_subscription` — "Avisame": a tourist asks to be reminded of ONE
 * venue event (HOS-2266). Independent of {@link venueFollows}.
 *
 * `remind_for_date` and `reminded_at` belong to the reminder job (HOS-2267);
 * they are created here so the three notice specs share one migration.
 *
 * A weekly event yields ONE reminder for its next date; after sending, the
 * reminder job soft-deletes the row so the button returns to "Avisame".
 *
 * `venue_id` is denormalised from the event for the gate and the owner count.
 */
export const venueEventSubscriptions = pgTable(
    'venue_event_subscription',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        venueId: uuid('venue_id')
            .notNull()
            .references(() => venues.id, { onDelete: 'cascade' }),
        venueEventId: uuid('venue_event_id')
            .notNull()
            .references(() => venueEvents.id, { onDelete: 'cascade' }),
        /** Calendar day the reminder is for (HOS-2267). */
        remindForDate: date('remind_for_date'),
        /** When the reminder went out (HOS-2267). */
        remindedAt: timestamp('reminded_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        /** One live subscription per (user, event). */
        venueEventSubscription_active_uniq: uniqueIndex('venueEventSubscription_active_uniq')
            .on(table.userId, table.venueEventId)
            .where(sql`deleted_at IS NULL`),
        /** Backs the audience scan of one event. */
        venueEventSubscription_eventId_idx: index('venueEventSubscription_eventId_idx').on(
            table.venueEventId
        ),
        /** Backs "Mi cuenta". */
        venueEventSubscription_userId_idx: index('venueEventSubscription_userId_idx').on(
            table.userId
        ),
        /** Backs the owner count of one venue. */
        venueEventSubscription_venueId_idx: index('venueEventSubscription_venueId_idx').on(
            table.venueId
        ),
        /** Backs the reminder scan (HOS-2267): due and not yet sent. */
        venueEventSubscription_due_idx: index('venueEventSubscription_due_idx')
            .on(table.remindForDate)
            .where(sql`reminded_at IS NULL AND deleted_at IS NULL`)
    })
);

export const venueFollowsRelations = relations(venueFollows, ({ one }) => ({
    user: one(users, { fields: [venueFollows.userId], references: [users.id] }),
    venue: one(venues, { fields: [venueFollows.venueId], references: [venues.id] })
}));

export const venueEventSubscriptionsRelations = relations(venueEventSubscriptions, ({ one }) => ({
    user: one(users, { fields: [venueEventSubscriptions.userId], references: [users.id] }),
    venue: one(venues, { fields: [venueEventSubscriptions.venueId], references: [venues.id] }),
    event: one(venueEvents, {
        fields: [venueEventSubscriptions.venueEventId],
        references: [venueEvents.id]
    })
}));

/** Select type of `venue_follow` rows. */
export type SelectVenueFollow = typeof venueFollows.$inferSelect;
/** Insert type of `venue_follow` rows. */
export type InsertVenueFollow = typeof venueFollows.$inferInsert;
/** Select type of `venue_event_subscription` rows. */
export type SelectVenueEventSubscription = typeof venueEventSubscriptions.$inferSelect;
/** Insert type of `venue_event_subscription` rows. */
export type InsertVenueEventSubscription = typeof venueEventSubscriptions.$inferInsert;
