import { VerticalEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';

/** The verticals that own a listing table, the only ones a preview link can point into. */
export const LISTING_PREVIEW_ENTITY_TYPES = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

/** One vertical whose listings can be previewed. */
export type ListingPreviewEntityType = (typeof LISTING_PREVIEW_ENTITY_TYPES)[number];

/**
 * `listing_preview_link` — the secret link that shows an unpublished listing as
 * if it were published (HOS-354 §6.8).
 *
 * One row per listing: issuing again rewrites the row in place, so exactly one
 * link is ever valid. Only the SHA-256 digest of the token is stored; the raw
 * token is returned once, at issue time.
 *
 * The listing is referenced by `(entity_type, entity_id)` because it can live in
 * any of the three listing tables. The public read re-checks the listing's state
 * on every request, so a deleted, moderated or purged listing stops answering
 * without any write here.
 */
export const listingPreviewLinks = pgTable(
    'listing_preview_link',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Vertical of the listing, i.e. which listing table `entity_id` points into. */
        entityType: varchar('entity_type', { length: 32 })
            .$type<ListingPreviewEntityType>()
            .notNull(),
        /** Id of the listing row in the table named by `entity_type`. */
        entityId: uuid('entity_id').notNull(),
        /** SHA-256 (hex) of the raw token. The raw token is never stored. */
        tokenDigest: text('token_digest').notNull(),
        /** Who issued the live token. */
        issuedById: uuid('issued_by_id').references(() => users.id, { onDelete: 'set null' }),
        issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        /** Set when the link is revoked. `null` while it is live. */
        revokedAt: timestamp('revoked_at', { withTimezone: true })
    },
    (table) => ({
        listing_preview_link_entity_uidx: uniqueIndex('listing_preview_link_entity_uidx').on(
            table.entityType,
            table.entityId
        ),
        listing_preview_link_token_digest_uidx: uniqueIndex(
            'listing_preview_link_token_digest_uidx'
        ).on(table.tokenDigest),
        listing_preview_link_entity_type_check: check(
            'listing_preview_link_entity_type_check',
            sql`${table.entityType} IN (${quotedList(LISTING_PREVIEW_ENTITY_TYPES)})`
        )
    })
);
