import type {
    AdminInfoType,
    ContactInfo,
    I18nText,
    PostalAddressType,
    Seo,
    SocialNetwork,
    TranslationMeta,
    VenuePolicies,
    Video
} from '@repo/schemas';
import { BUSINESS_LINE_RULES, BUSINESS_LINES } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    numeric,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';
import { destinations } from '../destination/destination.dbschema.ts';
import {
    PriceRangePgEnum,
    VenueEntryKindPgEnum,
    VenueTypePgEnum,
    VenueWhatsappVisibilityPgEnum
} from '../enums.dbschema.ts';
import { listingPublicationColumns } from '../listing/listing-publication-columns.ts';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { rVenueAmenity } from './r_venue_amenity.dbschema.ts';
import { rVenueFeature } from './r_venue_feature.dbschema.ts';
import { venueEvents } from './venue_event.dbschema.ts';
import { venueFaqs } from './venue_faq.dbschema.ts';
import { venueMenuSections } from './venue_menu_section.dbschema.ts';
import { venueReviews } from './venue_review.dbschema.ts';

/**
 * What kind of file a venue uploaded as its menu (HOS-895).
 *
 * - `image` — a photo or scan of the printed menu, the overwhelmingly common
 *   case for a small restaurant.
 * - `pdf` — the same thing, already digital, and the only one of the two that
 *   can carry several pages in one file.
 *
 * An enum rather than a MIME string or an extension sniffed off the URL: the
 * public page has to decide between an `<img>` and a document link, and a
 * decision taken from the tail of a Cloudinary URL is a decision that breaks
 * the first time a delivery transformation is appended to it.
 */
export const VenueMenuFileKindPgEnum = pgEnum('venue_menu_file_kind_enum', ['image', 'pdf']);

/**
 * Venue table — listings for food and beverage venues (SPEC-239).
 *
 * Mirrors the accommodation table shape as closely as possible:
 * - Same audit columns (createdById, updatedById, deletedById)
 * - Same publication state (`listingPublicationColumns`, V/03 §9)
 * - Same jsonb contact/social/media/seo/adminInfo pattern
 * - Additional columns specific to venue: type, priceRange, menuUrl, openingHours
 */
export const venues = pgTable(
    'venues',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: text('slug').notNull().unique(),
        name: text('name').notNull(),
        summary: text('summary').notNull(),
        description: text('description').notNull(),
        richDescription: text('rich_description'),
        // I18n columns (same pattern as accommodations — SPEC-212 style)
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        summaryI18n: jsonb('summary_i18n').$type<I18nText>(),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        richDescriptionI18n: jsonb('rich_description_i18n').$type<I18nText>(),
        /** Per (field, locale) translation provenance; written only by writeTranslationPairs (HOS-2658). */
        translationMeta: jsonb('translation_meta').$type<TranslationMeta>().default({}),
        /** Venue sub-category (RESTAURANT, BAR, CAFE, PARRILLA, etc.). */
        type: VenueTypePgEnum('type').notNull(),
        businessLines: text('business_lines').array().notNull(),
        /** Price-range tier for the venue (BUDGET/MID/HIGH/PREMIUM). Nullable until owner sets it. */
        priceRange: PriceRangePgEnum('price_range'),
        // Nightlife section (`nightInfo`, HOS-1846 / DEC-FAC-036, DEC-FAC-058).
        // Every column is nullable: the section belongs to the `nightlife`
        // business line only and a venue may carry none of these values.
        /** Whether entry is free, paid, or varies; null when the owner has not said. */
        entryKind: VenueEntryKindPgEnum('entry_kind'),
        /** Short localized note about the entry (e.g. "free until 1am"). */
        entryNoteI18n: jsonb('entry_note_i18n').$type<I18nText>(),
        /** Cover-charge floor in cents; only meaningful while {@link entryKind} is `paid`. */
        entryPriceFrom: integer('entry_price_from'),
        /**
         * When {@link entryPriceFrom} last changed. Server-managed: written only
         * by the venue service when the value actually changes, so re-sending the
         * same price does not claim a fresher date.
         */
        entryPriceUpdatedAt: timestamp('entry_price_updated_at', { withTimezone: true }),
        /**
         * Structured house rules (HOS-2060), validated by `VenuePoliciesSchema` on every
         * write. Nullable with no default: an undeclared policy is absent, not
         * `false`. Migration 0194 added it and backfilled it from the fields and
         * catalog rows it replaced; those columns are dropped in release N+1.
         */
        policies: jsonb('policies').$type<VenuePolicies>(),
        /**
         * Optional URL to the venue's online menu — the link the owner already
         * publishes somewhere else.
         *
         * Since HOS-895 this is ONE of three ways a venue can show its menu,
         * not the only one. The other two are the structured carta
         * (`venue_menu_sections` + `venue_menu_items`) and the
         * uploaded file below. All three may be set at once and none is
         * mandatory: an owner who does not want to type forty dishes must
         * still be able to publish.
         */
        menuUrl: text('menu_url'),
        /**
         * Public URL of an uploaded photo or PDF of the menu (HOS-895).
         *
         * Written by the upload route in the SAME request that stores the file,
         * which is the whole reason the column is written server-side rather
         * than diffed into the editor's PATCH body: an owner who uploads and
         * then walks away without saving used to leave the asset billing in
         * Cloudinary with nothing pointing at it — the orphan HOS-372 built
         * `venue_media` to stop.
         */
        menuFileUrl: text('menu_file_url'),
        /**
         * Provider-side identifier of {@link menuFileUrl}, kept so the delete
         * route can destroy the asset instead of merely forgetting its URL.
         * Nullable for the same reason the URL is; the two are set and cleared
         * together.
         */
        menuFilePublicId: text('menu_file_public_id'),
        /** Whether {@link menuFileUrl} is an image or a PDF. */
        menuFileKind: VenueMenuFileKindPgEnum('menu_file_kind'),
        // Jsonb grouped columns (matching accommodation pattern)
        contactInfo: jsonb('contact_info').$type<ContactInfo>(),
        /**
         * Who may see the WhatsApp button (HOS-2256 section 7.8), chosen by the
         * owner. NULLABLE on purpose: `NULL` means "the owner has not decided"
         * and reads as HIDDEN, the behaviour of every listing before the setting
         * existed, so a listing that already carries a `contact_info.whatsapp`
         * does not start showing it until its owner picks a value. A
         * `NOT NULL DEFAULT 'LOGGED_IN_ONLY'` would have opted all of them in.
         */
        whatsappVisibility: VenueWhatsappVisibilityPgEnum('whatsapp_visibility'),
        /**
         * Structured postal address (HOS-2189): street, number, floor, apartment
         * and coordinates, the same shape as `accommodations.location`. City,
         * neighborhood and department are NOT stored: they come from
         * `destination_id`. Nullable until the owner or an admin fills it.
         */
        location: jsonb('location').$type<PostalAddressType>(),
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
        socialNetworks: jsonb('social_networks').$type<SocialNetwork>(),
        /** Weekly opening hours — keyed by day name with open/close time strings. */
        openingHours: jsonb('opening_hours').$type<Record<string, unknown>>(),
        /**
         * Embedded videos for the listing (HOS-372).
         *
         * Deliberately its OWN column rather than rows in `venue_media`: a video is
         * an external YouTube/Vimeo URL pasted into a form, not an uploaded asset. It
         * cannot be orphaned in Cloudinary and has no per-operation persistence problem,
         * so a relational row would only add dead columns (`public_id`, `is_featured`,
         * file moderation) without solving anything.
         *
         * Photos live in `venue_media`; the `media` column above is being retired.
         */
        videos: jsonb('videos').$type<Video[]>(),
        seo: jsonb('seo').$type<Seo>(),
        adminInfo: jsonb('admin_info').$type<AdminInfoType>(),
        // FK relations
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        // HOS-1478 (V6.8a): the listing publication model of V/03 §9.
        ...listingPublicationColumns(),
        destinationId: uuid('destination_id')
            .notNull()
            .references(() => destinations.id, { onDelete: 'restrict' }),
        /**
         * Denormalized billing-state flag (HOS-1286) — mirror of
         * `accommodations.featured_by_entitlement`. True while a
         * `visibility-boost-venue-*` addon purchase grants an active
         * FEATURED_LISTING entitlement for THIS listing. Written only by the
         * billing sync primitives, never by admin curation. Since HOS-1419
         * dropped the admin-curated `is_featured` column it is the ONLY featuring
         * source: the public `isFeatured` value is derived from it in the PUBLIC
         * routes only (`resolvePublicIsFeatured`).
         *
         * **Only one source feeds it, unlike accommodation.** No venue plan
         * grants FEATURED_LISTING (the venue entitlement config grants
         * EDIT/PUBLISH/VIEW_BASIC_STATS per vertical and nothing else), so this
         * column has exactly one writer — the addon — where accommodation has
         * two (plan owner-wide + addon per-listing). A future venue plan that
         * grants featuring must add the plan-driven half; it does not exist yet
         * and is not stubbed here.
         *
         * ---
         * ## Why a denormalized column rather than deriving on read
         *
         * Deriving would join `featured_listing_addon_grants` →
         * `billing_addon_purchases` on every public read. The honest argument
         * FOR deriving is not performance: **a derived value cannot desync**,
         * while this column needs sync primitives and a reconcile cron — more
         * code, and more surface where the stored state can lie.
         *
         * It still loses, for a reason specific to this epic: `accommodations`
         * already denormalizes. Deriving here would leave TWO different
         * mechanisms answering one question, which is the asymmetry HOS-1257
         * exists to close — fixing one by creating another. And the cost of
         * being wrong is not symmetric: the column is a pattern this repo has
         * already validated, indexes, sync primitives and backstop cron
         * included, whereas the join would put a new query on a hot public path
         * with no precedent to consult when it misbehaves.
         *
         * If this is ever unified for real, the question is not "should venue
         * derive?" but "should BOTH derive?" — recorded here so whoever asks it
         * knows the alternative was considered and why it lost.
         */
        featuredByEntitlement: boolean('featured_by_entitlement').notNull().default(false),
        showExternalReputation: boolean('show_external_reputation').notNull().default(false),
        externalReputationToggleDecidedAt: timestamp('external_reputation_toggle_decided_at', {
            withTimezone: true
        }),
        externalReputationAutoEnabledAt: timestamp('external_reputation_auto_enabled_at', {
            withTimezone: true
        }),
        // HOS-3048: admin-set verification badge, mirroring `accommodations` (SPEC-291).
        // NO KYC: a manual admin action only. `verifiedAt` and `verifiedById` audit who
        // last verified or unverified. Public exposure is gated by the owner's
        // HAS_VERIFICATION_BADGE entitlement (the `verification` trait of `basicInfo`).
        isVerified: boolean('is_verified').notNull().default(false),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        verifiedById: uuid('verified_by_id').references(() => users.id, { onDelete: 'set null' }),
        // Denormalized aggregate stats (updated by trigger / service)
        reviewsCount: integer('reviews_count').notNull().default(0),
        /** Average rating across all review criteria (0.00–5.00). mode:'number' for JS coercion. */
        averageRating: numeric('average_rating', { precision: 3, scale: 2, mode: 'number' })
            .notNull()
            .default(0),
        /** Granular rating breakdown stored as JSONB (food/service/ambiance/value). */
        rating: jsonb('rating').$type<Record<string, unknown>>(),
        // Full audit (mirrors accommodation)
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        venues_business_lines_valid: check(
            'venues_business_lines_valid',
            sql`cardinality(${table.businessLines}) >= 1 AND ${table.businessLines} <@ ARRAY[${quotedList(BUSINESS_LINES.venue.map(({ value }) => value))}]::text[] AND CASE ${table.type}::text ${sql.join(
                Object.entries(BUSINESS_LINE_RULES.venue.typeRules).map(
                    ([type, rule]) =>
                        sql`WHEN '${sql.raw(type)}' THEN ${table.businessLines} <@ ARRAY[${quotedList(rule.allowed)}]::text[]`
                ),
                sql` `
            )} ELSE false END`
        ),
        // DEC-FAC-058: money is a non-negative integer of cents, and a price
        // only exists while the entry is `paid`. Declared here (not in `extras/`)
        // so drizzle-kit emits it with the columns and `check-schema-drift.sh`
        // sees it, following the `venues_business_lines_valid` precedent.
        venues_entry_price_nonnegative: check(
            'venues_entry_price_nonnegative',
            sql`${table.entryPriceFrom} >= 0`
        ),
        venues_entry_price_requires_paid: check(
            'venues_entry_price_requires_paid',
            sql`${table.entryPriceFrom} IS NULL OR ${table.entryKind} = 'paid'`
        ),
        venues_business_lines_gin_idx: index('venues_business_lines_gin_idx').using(
            'gin',
            table.businessLines
        ),
        venues_destinationId_idx: index('venues_destinationId_idx').on(table.destinationId),
        // HOS-1810: non-unique on purpose (the policy is the application's).
        venues_locationKey_idx: index('venues_locationKey_idx')
            .on(table.locationKey)
            .where(sql`${table.locationKey} IS NOT NULL AND ${table.deletedAt} IS NULL`),
        // HOS-1810: the backstop of the one-address rule. The service check is a
        // friendly pre-check and cannot see a concurrent publish; this index can.
        // `uniqueIndex` keeps one PUBLISHED, live, non-excepted listing per
        // (owner, place key). The violation is mapped to 409 DUPLICATE_LOCATION.
        venues_ownerId_locationKey_published_uniq: uniqueIndex(
            'venues_ownerId_locationKey_published_uniq'
        )
            .on(table.ownerId, table.locationKey)
            .where(
                sql`${table.publicationStatus} = 'PUBLISHED' AND ${table.deletedAt} IS NULL AND ${table.locationKey} IS NOT NULL AND (${table.locationExceptionAt} IS NULL OR ${table.locationExceptionKey} IS DISTINCT FROM ${table.locationKey})`
            ),
        // HOS-1641 (V6.9b): public and per-destination reads filter on
        // `publication_status = 'PUBLISHED'`; these replace the visibility indexes.
        venues_publicationStatus_idx: index('venues_publicationStatus_idx').on(
            table.publicationStatus
        ),
        venues_destinationId_publicationStatus_idx: index(
            'venues_destinationId_publicationStatus_idx'
        ).on(table.destinationId, table.publicationStatus),
        // HOS-1286: index for featuredByEntitlement, mirroring the accommodations
        // one — the only featuring source since HOS-1419 dropped `is_featured`.
        venues_featuredByEntitlement_idx: index('venues_featuredByEntitlement_idx').on(
            table.featuredByEntitlement
        ),
        // HOS-3048: index for admin verified-badge queries/filters.
        venues_isVerified_idx: index('venues_isVerified_idx').on(table.isVerified),
        venues_type_idx: index('venues_type_idx').on(table.type),
        venues_ownerId_idx: index('venues_ownerId_idx').on(table.ownerId),
        venues_deletedAt_idx: index('venues_deletedAt_idx').on(table.deletedAt),
        // Composite indexes (same pattern as accommodations)
        venues_ownerId_deletedAt_idx: index('venues_ownerId_deletedAt_idx').on(
            table.ownerId,
            table.deletedAt
        )
    })
);

export const venuesRelations = relations(venues, ({ one, many }) => ({
    owner: one(users, {
        fields: [venues.ownerId],
        references: [users.id]
    }),
    createdBy: one(users, {
        fields: [venues.createdById],
        references: [users.id]
    }),
    updatedBy: one(users, {
        fields: [venues.updatedById],
        references: [users.id]
    }),
    deletedBy: one(users, {
        fields: [venues.deletedById],
        references: [users.id]
    }),
    destination: one(destinations, {
        fields: [venues.destinationId],
        references: [destinations.id]
    }),
    amenities: many(rVenueAmenity, { relationName: 'venueToAmenity' }),
    features: many(rVenueFeature, { relationName: 'venueToFeature' }),
    reviews: many(venueReviews),
    faqs: many(venueFaqs),
    menuSections: many(venueMenuSections),
    /** The venue's own agenda — HOS-1042. */
    venueEvents: many(venueEvents)
}));

/** Type-inferred insert type for venue rows. */
export type InsertVenue = typeof venues.$inferInsert;
/** Type-inferred select type for venue rows. */
export type SelectVenue = typeof venues.$inferSelect;
