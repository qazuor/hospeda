import { sql } from 'drizzle-orm';
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import {
    LISTING_PREVIEW_ENTITY_TYPES,
    type ListingPreviewEntityType
} from '../listing/listing-preview-link.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';

/**
 * `account_claim_listing` — the listings that go live when the customer claims the account
 * (HOS-354 §6.7). A row with neither `published_at` nor `failure_reason` is still to be
 * done, which is how an interrupted claim is completed on the next visit.
 */
export const accountClaimListings = pgTable(
    'account_claim_listing',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** Vertical of the listing, i.e. which listing table `listing_id` points into. */
        vertical: varchar('vertical', { length: 32 }).$type<ListingPreviewEntityType>().notNull(),
        listingId: uuid('listing_id').notNull(),
        /** SHA-256 of the token that previews it from the claim page, while the invite lives. */
        previewTokenDigest: text('preview_token_digest').notNull(),
        /** Operator who prepared it. */
        preparedById: uuid('prepared_by_id').references(() => users.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        publishedAt: timestamp('published_at', { withTimezone: true }),
        /** Error reason of the publication, when it was refused. */
        failureReason: text('failure_reason')
    },
    (table) => ({
        account_claim_listing_listing_uidx: uniqueIndex('account_claim_listing_listing_uidx').on(
            table.vertical,
            table.listingId
        ),
        account_claim_listing_preview_uidx: uniqueIndex('account_claim_listing_preview_uidx').on(
            table.previewTokenDigest
        ),
        account_claim_listing_user_idx: index('account_claim_listing_user_idx').on(table.userId),
        account_claim_listing_vertical_check: check(
            'account_claim_listing_vertical_check',
            sql`${table.vertical} IN (${quotedList(LISTING_PREVIEW_ENTITY_TYPES)})`
        )
    })
);
