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
import { agreements } from '../vertical/agreement.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';

/**
 * What the claim may still do with a draft that had to wait for an agreement (HOS-4544).
 * `EXPLICIT_PUBLICATION_REQUIRED` is final: only the customer's Publish press puts it live.
 */
export const CLAIM_RESUME_DISPOSITIONS = [
    'WAITING_AGREEMENT',
    'EXPLICIT_PUBLICATION_REQUIRED',
    'AUTO'
] as const;
/** One of {@link CLAIM_RESUME_DISPOSITIONS}. */
export type ClaimResumeDisposition = (typeof CLAIM_RESUME_DISPOSITIONS)[number];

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
        failureReason: text('failure_reason'),
        /** Agreement the draft had to wait for; never a version, which a replacement closes. */
        waitingAgreementId: uuid('waiting_agreement_id').references(() => agreements.id, {
            onDelete: 'set null'
        }),
        /** `null` while the draft never had to wait. */
        resumeDisposition: varchar('resume_disposition', {
            length: 32
        }).$type<ClaimResumeDisposition>()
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
        ),
        account_claim_listing_disposition_check: check(
            'account_claim_listing_disposition_check',
            sql`${table.resumeDisposition} IN (${quotedList(CLAIM_RESUME_DISPOSITIONS)})`
        )
    })
);
