import type {
    AccommodationFamily,
    AccommodationLocationType,
    AccommodationPolicies,
    AdminInfoType,
    ContactInfo,
    I18nText,
    Seo,
    SocialNetwork,
    TranslationMeta,
    UnitNoun,
    Video
} from '@repo/schemas';
import { ACCOMMODATION_FAMILIES, BUSINESS_LINES, UNIT_NOUNS } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    numeric,
    pgTable,
    smallint,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { accommodationExternalListings } from '../accommodation-external/accommodation_external_listings.dbschema.ts';
import { destinations } from '../destination/destination.dbschema.ts';
import { AccommodationTypePgEnum } from '../enums.dbschema.ts';
import { listingPublicationColumns } from '../listing/listing-publication-columns.ts';
import { rEntityTag } from '../tag/r_entity_tag.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { accommodationFaqs } from './accommodation_faq.dbschema.ts';
import { accommodationIaData } from './accommodation_iaData.dbschema.ts';
import { accommodationMedia } from './accommodation_media.dbschema.ts';
import { accommodationReviews } from './accommodation_review.dbschema.ts';
import { rAccommodationAmenity } from './r_accommodation_amenity.dbschema.ts';
import { rAccommodationFeature } from './r_accommodation_feature.dbschema.ts';

export const accommodations = pgTable(
    'accommodations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: text('slug').notNull().unique(),
        name: text('name').notNull(),
        summary: text('summary').notNull(),
        type: AccommodationTypePgEnum('type').notNull(),
        businessLines: text('business_lines')
            .array()
            .notNull()
            .default(
                sql.raw(
                    `ARRAY[${BUSINESS_LINES.accommodation.map(({ value }) => `'${value}'`).join(', ')}]::text[]`
                )
            ),
        /**
         * HOS-55: `SINGLE` is a common listing; `COMPLEX` and `HOTEL` hold units in
         * `accommodation_unit_group` / `accommodation_unit`. A `SINGLE` listing has no row
         * in those tables.
         */
        family: varchar('family', { length: 16 })
            .$type<AccommodationFamily>()
            .notNull()
            .default('SINGLE'),
        /** HOS-55: the word the owner uses for the units. NULL if and only if `SINGLE`. */
        unitNoun: varchar('unit_noun', { length: 16 }).$type<UnitNoun>(),
        /**
         * HOS-55: how many units the owner said they had when creating the listing. Only
         * shows progress to the owner; NEVER public.
         */
        plannedUnitCount: smallint('planned_unit_count'),
        description: text('description').notNull(),
        /**
         * SPEC-187 P2-T2: rich-text (markdown) variant of the description.
         * Presence on the public payload is the ONLY signal the web client
         * uses to pick rich vs. plain rendering (FR-3b, FR-4). Absent on the
         * row = the owning host is not entitled, or the field has not been
         * filled in. Nullable on purpose: never backfilled (PD-3 keeps the
         * column add as a separate, additive migration from the P0 strip).
         * Bounded to 5000 chars at the API layer by the Zod schema in
         * `packages/schemas/src/entities/accommodation/accommodation.schema.ts`.
         */
        richDescription: text('rich_description'),
        // SPEC-212: I18nText columns for multi-language content
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        summaryI18n: jsonb('summary_i18n').$type<I18nText>(),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        richDescriptionI18n: jsonb('rich_description_i18n').$type<I18nText>(),
        translationMeta: jsonb('translation_meta').$type<TranslationMeta>().default({}),
        contactInfo: jsonb('contact_info').$type<ContactInfo>(),
        socialNetworks: jsonb('social_networks').$type<SocialNetwork>(),
        price: jsonb('price').$type<Record<string, unknown>>(),
        location: jsonb('location').$type<AccommodationLocationType>(),
        // HOS-1810 (one-address rule). `location_key` is the normalized place key
        // derived from `location` + `destination_id` by `buildLocationKey`; it is
        // written ONLY by the service hooks, never by a request body. NULL means the
        // address is not comparable (no number, `s/n`). The `location_exception_*`
        // trio is an admin-granted exception, in force when `..._at` is set.
        locationKey: text('location_key'),
        locationExceptionBy: uuid('location_exception_by').references(() => users.id, {
            onDelete: 'set null'
        }),
        locationExceptionReason: text('location_exception_reason'),
        locationExceptionAt: timestamp('location_exception_at', { withTimezone: true }),
        // The `location_key` the exception was granted for. The exception is in force only
        // while `location_key` still equals it, so moving the listing to another address
        // ends the exemption on any write path (HOS-1810).
        locationExceptionKey: text('location_exception_key'),
        /**
         * Embedded videos for the accommodation (HOS-372).
         *
         * SPEC-204's D1 decision kept videos in the `media` JSONB blob while photos moved
         * to `accommodation_media`. Now that the blob is being dropped, they need a home
         * of their own — but NOT a relational row: a video is an external YouTube/Vimeo
         * URL, not an uploaded asset, so it cannot be orphaned in Cloudinary and would
         * only carry dead columns (`public_id`, `is_featured`, file moderation).
         *
         * Rendered by the `/alojamientos/:slug/fotos` gallery page, which is the only
         * public surface that displays them. Guarded by `videosPreservation.test.ts`.
         */
        videos: jsonb('videos').$type<Video[]>(),
        // Denormalized billing-state flag (SPEC-292, renamed SPEC-309): true when the
        // owner's plan OR a customer-level addon grants an active FEATURED_LISTING
        // entitlement. Set/cleared by the billing-sync primitives — never written by
        // admin curation. Since HOS-1419 dropped the admin-curated `is_featured`
        // column this is the ONLY featuring source: the public `isFeatured` value is
        // derived from it. This column is the hot-path denormalization so public
        // queries do not join billing tables.
        featuredByEntitlement: boolean('featured_by_entitlement').notNull().default(false),
        /**
         * SPEC-237: master toggle — when false the public detail page hides all
         * external reputation blocks (links + review snippets) regardless of
         * individual listing showLink / showReviews settings. Defaults to false
         * so that the feature ships dark and the host opts in explicitly.
         */
        showExternalReputation: boolean('show_external_reputation').notNull().default(false),
        /**
         * Timestamp of the owner's last explicit decision about the external
         * reputation master toggle — set on EVERY manual toggle (on or off) and
         * by the one-time automatic enable.
         *
         * The automatic enable is allowed ONLY while this column is NULL: once
         * the owner has ever touched the checkbox, the automation never acts
         * again and can neither re-enable nor disable what the owner chose.
         */
        externalReputationToggleDecidedAt: timestamp('external_reputation_toggle_decided_at', {
            withTimezone: true
        }),
        /**
         * Set ONLY by the automatic enable — never by a manual toggle.
         *
         * Drives the editor notice that tells the owner the section was turned
         * on for them. The notice is shown only while this timestamp equals
         * {@link externalReputationToggleDecidedAt}, i.e. the owner has not made
         * a manual decision since the automation fired.
         */
        externalReputationAutoEnabledAt: timestamp('external_reputation_auto_enabled_at', {
            withTimezone: true
        }),
        // SPEC-291: Admin-set verification badge. NO KYC — manual admin action only.
        // verifiedAt and verifiedById are audit columns tracking who last verified/unverified.
        isVerified: boolean('is_verified').notNull().default(false),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        verifiedById: uuid('verified_by_id').references(() => users.id, { onDelete: 'set null' }),
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        // HOS-1478 (V6.8a): the listing publication model of V/03 §9.
        ...listingPublicationColumns(),
        destinationId: uuid('destination_id')
            .notNull()
            .references(() => destinations.id, {
                onDelete: 'restrict'
            }),
        reviewsCount: integer('reviews_count').notNull().default(0),
        /** Average guest rating (0.00-5.00). Drizzle mode:'number' ensures runtime JS number type. */
        averageRating: numeric('average_rating', { precision: 3, scale: 2, mode: 'number' })
            .notNull()
            .default(0),
        seo: jsonb('seo').$type<Seo>(),
        adminInfo: jsonb('admin_info').$type<AdminInfoType>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' }),
        lastWarnedAt: timestamp('last_warned_at', { withTimezone: true }),
        extraInfo: jsonb('extra_info').$type<Record<string, unknown>>(),
        /**
         * Structured house rules (HOS-2060), validated by `AccommodationPoliciesSchema` on every
         * write. Nullable with no default: an undeclared policy is absent, not
         * `false`. Migration 0194 added it and backfilled it from the fields and
         * catalog rows it replaced; those are removed in release N+1.
         */
        policies: jsonb('policies').$type<AccommodationPolicies>(),
        rating: jsonb('rating').$type<Record<string, unknown>>()
    },
    (table) => ({
        accommodations_business_lines_valid: check(
            'accommodations_business_lines_valid',
            sql`cardinality(${table.businessLines}) >= 1 AND ${table.businessLines} <@ ARRAY[${quotedList(BUSINESS_LINES.accommodation.map(({ value }) => value))}]::text[]`
        ),
        // HOS-55: closed lists built from the `@repo/schemas` constants.
        accommodations_family_valid: check(
            'accommodations_family_valid',
            sql`${table.family} IN (${quotedList(ACCOMMODATION_FAMILIES)})`
        ),
        accommodations_unit_noun_valid: check(
            'accommodations_unit_noun_valid',
            sql`${table.unitNoun} IN (${quotedList(UNIT_NOUNS)})`
        ),
        accommodations_unit_noun_iff_multi: check(
            'accommodations_unit_noun_iff_multi',
            sql`(${table.family} = 'SINGLE') = (${table.unitNoun} IS NULL)`
        ),
        accommodations_planned_unit_count_valid: check(
            'accommodations_planned_unit_count_valid',
            sql`${table.plannedUnitCount} BETWEEN 1 AND 300`
        ),
        // HOS-55: multi-unit listings are the minority, so the index only holds them.
        accommodations_family_idx: index('accommodations_family_idx')
            .on(table.family)
            .where(sql`${table.deletedAt} IS NULL AND ${table.family} <> 'SINGLE'`),
        accommodations_business_lines_gin_idx: index('accommodations_business_lines_gin_idx').using(
            'gin',
            table.businessLines
        ),
        // SPEC-291: index for admin verified-badge queries/filters.
        accommodations_isVerified_idx: index('accommodations_isVerified_idx').on(table.isVerified),
        // SPEC-292: indexes for featuredByEntitlement (renamed SPEC-309), the only
        // featuring source since HOS-1419 dropped `is_featured`.
        accommodations_featuredByEntitlement_idx: index(
            'accommodations_featuredByEntitlement_idx'
        ).on(table.featuredByEntitlement),
        // HOS-1641 (V6.9b): public and per-destination reads filter on
        // `publication_status = 'PUBLISHED'`; these replace the visibility and
        // lifecycle indexes that served them.
        accommodations_publicationStatus_idx: index('accommodations_publicationStatus_idx').on(
            table.publicationStatus
        ),
        accommodations_destinationId_publicationStatus_idx: index(
            'accommodations_destinationId_publicationStatus_idx'
        ).on(table.destinationId, table.publicationStatus),
        accommodations_ownerId_idx: index('accommodations_ownerId_idx').on(table.ownerId),
        accommodations_type_idx: index('accommodations_type_idx').on(table.type),
        accommodations_createdAt_idx: index('accommodations_createdAt_idx').on(table.createdAt),
        // Performance index for soft delete queries
        accommodations_deletedAt_idx: index('accommodations_deletedAt_idx').on(table.deletedAt),
        accommodations_ownerId_deletedAt_idx: index('accommodations_ownerId_deletedAt_idx').on(
            table.ownerId,
            table.deletedAt
        ),
        // HOS-1810: non-unique on purpose (the policy is the application's).
        accommodations_locationKey_idx: index('accommodations_locationKey_idx')
            .on(table.locationKey)
            .where(sql`${table.locationKey} IS NOT NULL AND ${table.deletedAt} IS NULL`),
        // HOS-1810: the backstop of the one-address rule. The service check is a
        // friendly pre-check and cannot see a concurrent publish; this index can.
        // `uniqueIndex` keeps one PUBLISHED, live, non-excepted listing per
        // (owner, place key). The violation is mapped to 409 DUPLICATE_LOCATION.
        accommodations_ownerId_locationKey_published_uniq: uniqueIndex(
            'accommodations_ownerId_locationKey_published_uniq'
        )
            .on(table.ownerId, table.locationKey)
            .where(
                sql`${table.publicationStatus} = 'PUBLISHED' AND ${table.deletedAt} IS NULL AND ${table.locationKey} IS NOT NULL AND (${table.locationExceptionAt} IS NULL OR ${table.locationExceptionKey} IS DISTINCT FROM ${table.locationKey})`
            )
    })
);

export const accommodationsRelations = relations(accommodations, ({ one, many }) => ({
    owner: one(users, {
        fields: [accommodations.ownerId],
        references: [users.id]
    }),
    createdBy: one(users, {
        fields: [accommodations.createdById],
        references: [users.id]
    }),
    updatedBy: one(users, {
        fields: [accommodations.updatedById],
        references: [users.id]
    }),
    deletedBy: one(users, {
        fields: [accommodations.deletedById],
        references: [users.id]
    }),
    destination: one(destinations, {
        fields: [accommodations.destinationId],
        references: [destinations.id]
    }),
    amenities: many(rAccommodationAmenity, { relationName: 'accommodationToAmenity' }),
    features: many(rAccommodationFeature, { relationName: 'accommodationToFeature' }),
    reviews: many(accommodationReviews),
    faqs: many(accommodationFaqs),
    media: many(accommodationMedia),
    iaData: many(accommodationIaData),
    tags: many(rEntityTag),
    externalListings: many(accommodationExternalListings)
}));
