import { relations } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { accommodations } from './accommodation.dbschema.ts';

/**
 * `accommodation_calendar_export` — the secret iCal feed an owner subscribes
 * external calendars (Airbnb, Booking, Google) to (HOS-2588).
 *
 * One row per accommodation (unique on `accommodation_id`): regenerating the
 * token rewrites the row in place, so exactly one URL is ever valid. Only the
 * SHA-256 digest of the token is stored; the raw token is shown to the owner
 * once, at issue time, and a lost URL is regenerated rather than recovered.
 *
 * `owner_id` pins the feed to the owner who issued it. If the listing changes
 * hands the digest no longer matches the current owner and the feed stops
 * answering, without any write on transfer.
 *
 * Revoking sets `revoked_at` (kept for audit); issuing again clears it.
 */
export const accommodationCalendarExport = pgTable(
    'accommodation_calendar_export',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accommodationId: uuid('accommodation_id')
            .notNull()
            .references(() => accommodations.id, { onDelete: 'cascade' }),
        /** The owner who issued the token; a different current owner invalidates it. */
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** SHA-256 (hex) of the raw token. The raw token is never stored. */
        tokenDigest: text('token_digest').notNull(),
        /** Set when the owner revokes the feed. `null` while the feed is live. */
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        /** When the first token was issued. */
        issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
        /** When the token was last regenerated (equals `issued_at` until then). */
        rotatedAt: timestamp('rotated_at', { withTimezone: true }).defaultNow().notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        accommodationCalendarExport_accommodationId_uq: uniqueIndex(
            'accommodationCalendarExport_accommodationId_uq'
        ).on(table.accommodationId),
        accommodationCalendarExport_tokenDigest_uq: uniqueIndex(
            'accommodationCalendarExport_tokenDigest_uq'
        ).on(table.tokenDigest),
        accommodationCalendarExport_ownerId_idx: index(
            'accommodationCalendarExport_ownerId_idx'
        ).on(table.ownerId)
    })
);

export const accommodationCalendarExportRelations = relations(
    accommodationCalendarExport,
    ({ one }) => ({
        accommodation: one(accommodations, {
            fields: [accommodationCalendarExport.accommodationId],
            references: [accommodations.id]
        }),
        owner: one(users, {
            fields: [accommodationCalendarExport.ownerId],
            references: [users.id]
        })
    })
);
