import type { I18nText } from '@repo/schemas';
import { relations } from 'drizzle-orm';
import {
    boolean,
    jsonb,
    pgTable,
    smallint,
    timestamp,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { venues } from './venue.dbschema.ts';

/**
 * `venue_birthday_benefit` — the birthday benefit of ONE venue (HOS-2278), 1 to 1
 * with the listing (owner decision #43: one benefit per venue).
 *
 * It works like a sign on the listing and is claimed at the venue: it does NOT need
 * an accepted reservation (decision #44). A guest who ticks "Es mi cumpleaños" when
 * booking gets a COPY of the benefit text stored on the reservation
 * (`venue_reservation.birthday_benefit_snapshot`), so editing the benefit later never
 * changes what a reservation already made was promised.
 *
 * ## Constraints in the extras carril
 *
 * `min_party_size BETWEEN 2 AND 50` and the `valid_weekdays` shape (every element in
 * `0..6`, cardinality `1..7`) are CHECKs hand-written in
 * `migrations/extras/068-hos2277-hos2278-group-birthday.constraints.sql`.
 *
 * `venue_reservation.birthday_benefit_id` references this table with ON DELETE
 * RESTRICT, so the listing PURGE must delete the reservations BEFORE the benefit
 * (`listing-purge.model.ts`). The row hangs from the listing (FK to `venues`, ON DELETE
 * CASCADE) and has a PURGED row in `scripts/guards/purged-closed-list.json`.
 */
export const venueBirthdayBenefits = pgTable(
    'venue_birthday_benefit',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** FK to the owning listing. One benefit per venue (unique index below). */
        venueId: uuid('venue_id')
            .notNull()
            .references(() => venues.id, { onDelete: 'cascade' }),
        /** The owner can switch the sign off without losing the text. */
        isActive: boolean('is_active').notNull().default(true),
        /** Localized title. Each language up to 80 characters (Zod). */
        titleI18n: jsonb('title_i18n').$type<I18nText>().notNull(),
        /** Localized description. Each language up to 300 characters (Zod). */
        descriptionI18n: jsonb('description_i18n').$type<I18nText>().notNull(),
        /** Smallest party the benefit applies to; `null` means no minimum. CHECK `2..50` (extras). */
        minPartySize: smallint('min_party_size'),
        /** The venue asks for the ID at the door. */
        requiresId: boolean('requires_id').notNull().default(false),
        /** Covered weekdays, `0` = Sunday .. `6` = Saturday; `null` means every day. */
        validWeekdays: smallint('valid_weekdays').array(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        venueBirthdayBenefit_venueId_uniq: uniqueIndex('venue_birthday_benefit_venue_id_uniq').on(
            table.venueId
        )
    })
);

export const venueBirthdayBenefitsRelations = relations(venueBirthdayBenefits, ({ one }) => ({
    venue: one(venues, {
        fields: [venueBirthdayBenefits.venueId],
        references: [venues.id]
    })
}));

/** Type-inferred insert type for venue_birthday_benefit rows. */
export type InsertVenueBirthdayBenefit = typeof venueBirthdayBenefits.$inferInsert;
/** Type-inferred select type for venue_birthday_benefit rows. */
export type SelectVenueBirthdayBenefit = typeof venueBirthdayBenefits.$inferSelect;
