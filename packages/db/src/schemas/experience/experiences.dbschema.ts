import type {
    AdminInfoType,
    ContactInfo,
    ExperiencePolicies,
    I18nText,
    PostalAddressType,
    Seo,
    SocialNetwork,
    TranslationMeta,
    Video
} from '@repo/schemas';
import { BUSINESS_LINES } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    doublePrecision,
    index,
    integer,
    jsonb,
    numeric,
    pgTable,
    text,
    timestamp,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { destinations } from '../destination/destination.dbschema.ts';
import { ExperiencePriceUnitPgEnum, ExperienceTypePgEnum } from '../enums.dbschema.ts';
import { listingPublicationColumns } from '../listing/listing-publication-columns.ts';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { experienceFaqs } from './experience_faq.dbschema.ts';
import { experienceReviews } from './experience_review.dbschema.ts';
import { rExperienceAmenity } from './r_experience_amenity.dbschema.ts';
import { rExperienceFeature } from './r_experience_feature.dbschema.ts';

/**
 * Experiences table — listings for tourism services and experiences (SPEC-240).
 *
 * Mirrors the legacy listing table shape as closely as possible:
 * - Same audit columns (createdById, updatedById, deletedById)
 * - Same publication state (`listingPublicationColumns`, V/03 §9)
 * - Same jsonb contact/social/media/seo/adminInfo pattern
 * - Same i18n columns pattern (nameI18n, summaryI18n, descriptionI18n, richDescriptionI18n)
 * - Same rating aggregate columns (reviewsCount, averageRating, rating)
 * - Entity-specific columns: type (ExperienceTypePgEnum), priceFrom (integer centavos),
 *   priceUnit (ExperiencePriceUnitPgEnum), isPriceOnRequest (boolean)
 * - openingHours stored as jsonb on main table (same choice as venue — PARITY)
 */
export const experiences = pgTable(
    'experiences',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: text('slug').notNull().unique(),
        name: text('name').notNull(),
        summary: text('summary').notNull(),
        description: text('description').notNull(),
        richDescription: text('rich_description'),
        // I18n columns (same pattern as venue — SPEC-212 style)
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        summaryI18n: jsonb('summary_i18n').$type<I18nText>(),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        richDescriptionI18n: jsonb('rich_description_i18n').$type<I18nText>(),
        /** Per (field, locale) translation provenance; written only by writeTranslationPairs (HOS-2658). */
        translationMeta: jsonb('translation_meta').$type<TranslationMeta>().default({}),
        /** Experience sub-category (CAR_RENTAL, TOUR_GUIDE, EXCURSION, etc.). */
        type: ExperienceTypePgEnum('type').notNull(),
        businessLines: text('business_lines')
            .array()
            .notNull()
            .default(
                sql.raw(
                    `ARRAY[${BUSINESS_LINES.experience.map(({ value }) => `'${value}'`).join(', ')}]::text[]`
                )
            ),
        /**
         * Starting price in integer centavos (project-wide "Money = integer" rule).
         *
         * NULLABLE since HOS-1943 (owner decision 01/11, option a): an experience
         * with `isPriceOnRequest = true` has no price, and stores NULL rather than
         * 0. A 0 read as "$0" (free) everywhere the flag was not checked first,
         * and sorted as the cheapest listing. NULL is "no price", which every
         * consumer has to handle explicitly.
         *
         * No default: a row that omits the price must not be born with a fake 0.
         *
         * Two directions, enforced differently, and NOT by the database:
         * - NULL ⇒ on request. Creates through the API: the `*Checked` create
         *   schemas (`requirePriceFromUnlessOnRequest`). Updates:
         *   `ExperienceService._beforeUpdate` rejects (VALIDATION_ERROR) a write
         *   that leaves the flag off with a NULL price, judged against the row
         *   the hook already loaded. A write that bypasses the service (raw SQL,
         *   a seed) is not covered.
         * - On request ⇒ NULL. `ExperienceService` writes NULL whenever the flag
         *   is on after the write. Rows written before HOS-1943 hold 0 until
         *   `0132-hos1943-price-on-request-null` runs; rows with a positive price
         *   behind the flag are left as they are.
         *
         * No CHECK constraint yet. It cannot ship in the same release as the
         * backfill: `db:apply-extras` runs BEFORE `db:seed:migrate`, so it would
         * reject the rows the backfill has not reached. Until it lands, readers
         * must treat NULL, 0 and a hidden positive price as "no price shown".
         */
        priceFrom: integer('price_from'),
        /**
         * Billing unit (per_day / per_hour / per_person / per_group).
         *
         * NULLABLE since H-156: an experience with `isPriceOnRequest = true` has
         * no price, so it has no unit to bill it in. Requiring one forced the
         * owner to declare the unit of a price that does not exist, and left the
         * row asserting three things at once — "the price is on request", "the
         * price is 0", and "it is charged per person".
         *
         * INVARIANT: `priceUnit` is null ONLY when `isPriceOnRequest` is true.
         * A listing with a real price still requires a unit — that rule is
         * enforced on the create schemas rather than here, because a CHECK
         * constraint cannot express it across the API's partial updates.
         */
        priceUnit: ExperiencePriceUnitPgEnum('price_unit'),
        /**
         * When true, the UI shows "Consultar precio" instead of the numeric priceFrom.
         * Store priceFrom = NULL alongside this flag (HOS-1943).
         */
        isPriceOnRequest: boolean('is_price_on_request').notNull().default(false),
        /**
         * Where the experience starts — the address or the landmark the traveller
         * has to show up at (HOS-1048).
         *
         * Neither `destinationId` nor `contactInfo` could answer this: the first
         * is the CITY (it lists and filters, it does not tell anyone where to
         * stand), and the second is the provider's own phone and mail. Before
         * this column `experiences` carried no address and no coordinate at all.
         *
         * Free text on purpose: many meeting points in the region are a landmark
         * rather than a street number ("muelle 3 del puerto", "la rotonda de
         * acceso"), and a structured address would force the owner to invent a
         * street for a place that has none.
         *
         * NOT gated by any entitlement — this is ficha data, available from the
         * basic tier. Only the MAP that draws it and the how-to-get-there
         * instructions are the paid half of the feature (HOS-1049).
         */
        meetingPoint: text('meeting_point'),
        /**
         * Optional postal address (HOS-806): street, number, floor, apartment.
         * NOT coordinates — the only pin is `meeting_point_lat`/`_long`. City and
         * department come from the destination. NULL = no address.
         */
        location: jsonb('location').$type<Omit<PostalAddressType, 'coordinates'>>(),
        /**
         * Latitude of the meeting point in decimal degrees (WGS84), nullable.
         *
         * Plain `double precision` following the `points_of_interest` precedent
         * (HOS-138) — deliberately NOT the JSONB/string coordinate shape
         * `accommodations` and `destinations` use, which costs a `::numeric`
         * cast at every read and invites the `long`/`lng` confusion.
         *
         * Null means "no coordinate", not an error: an owner may describe the
         * meeting point in words and never pin it. Consumers must render the
         * text on its own in that case.
         */
        meetingPointLat: doublePrecision('meeting_point_lat'),
        /**
         * Longitude of the meeting point in decimal degrees (WGS84), nullable.
         * Named `long` (not `lng`) for consistency with `@repo/db`'s `geo.ts`
         * helpers and with `points_of_interest`. See {@link meetingPointLat}.
         */
        meetingPointLong: doublePrecision('meeting_point_long'),
        /**
         * HOW TO GET THERE — the paid half of the meeting point (HOS-1049).
         * One free-text instruction per item: where to park, which bus, how far
         * the walk is from the road, what landmark to look for.
         *
         * ## Why a list and not one prose block
         *
         * Same reasoning as {@link whatToBring} and {@link requirements}, which
         * this column sits beside: "estacioná en la bajada municipal",
         * "el colectivo 4 te deja en la rotonda" and "son 300 m por camino de
         * tierra" are three independent facts a traveller reads one at a time,
         * not a paragraph. A list also renders as a list on the ficha without a
         * markdown pipeline, so this needs no sanitisation surface and does not
         * overlap `richDescription`'s own entitlement.
         *
         * `text[]` with `NOT NULL DEFAULT '{}'`, following the same precedent:
         * "no instructions" is an empty array, never NULL, so every consumer
         * has exactly ONE empty value to test instead of two.
         *
         * ## This one IS entitlement-gated — the only ficha column that is
         *
         * `meeting_point` and its two coordinates are ficha data on every tier
         * (HOS-1048). This column, and the MAP drawn from those coordinates,
         * are `manage_experience_directions` — `experience-pro` and above
         * (owner decision, 2026-09-01). The rows are never deleted on a
         * downgrade: the public route withholds them live, exactly as
         * `manage_venue_menu` withholds a downgraded venue's carta.
         */
        meetingPointDirections: text('meeting_point_directions').array().notNull().default([]),
        /**
         * How long the experience lasts, in whole MINUTES (HOS-898).
         *
         * Structured rather than free text ("2 horas aprox") for one decisive
         * reason: the ficha renders in es/en/pt, and a free-text duration is
         * written once in one language and shown untranslated to the other two.
         * An integer is formatted per locale at render time.
         *
         * Minutes, not hours, because a 45-minute city walk and a 90-minute
         * boat ride are both real and neither is a whole number of hours. The
         * editor asks for hours + minutes and multiplies; the column stores the
         * sum, so there is exactly one number to compare, sort or filter on
         * later.
         *
         * Nullable: an owner who has not declared a duration is not an error.
         * NOT entitlement-gated — ficha data from the basic tier.
         */
        durationMinutes: integer('duration_minutes'),
        /**
         * Yearly season the experience operates in, `MM-DD` (HOS-1040). Both or
         * neither: the CHECK lives in `extras/070`.
         */
        seasonStart: varchar('season_start', { length: 5 }),
        seasonEnd: varchar('season_end', { length: 5 }),
        /** The owner takes departure reservation requests (HOS-1040). Off by default. */
        acceptsReservations: boolean('accepts_reservations').default(false).notNull(),
        /**
         * What the traveller has to BRING — repellent, closed shoes, swimsuit
         * (HOS-1046). One free-text line per item.
         *
         * A separate column from {@link requirements}, not one list with a
         * `type` discriminator. The two answer different questions: this is a
         * packing list the traveller acts on, `requirements` is an eligibility
         * gate that may exclude them outright. They render under different
         * headings with different tone, and a discriminator would exist only to
         * re-derive at read time a split we already know at write time.
         *
         * `text[]` with `NOT NULL DEFAULT '{}'` following the
         * `amenities.applicable_verticals` precedent: "no items" is an empty
         * array, never NULL, so every consumer has exactly one empty value to
         * test instead of two.
         */
        whatToBring: text('what_to_bring').array().notNull().default([]),
        /**
         * REQUIREMENTS to take part — minimum age, knowing how to swim, fitness
         * level, health restrictions (HOS-1046). One free-text line per item.
         *
         * Free text rather than a catalog of tick-boxes: "edad mínima 12 años"
         * and "no apto para embarazadas" carry a number and a nuance a fixed
         * catalog row cannot hold, and every provider's threshold differs.
         * See {@link whatToBring} for why this is its own column.
         */
        requirements: text('requirements').array().notNull().default([]),
        /**
         * Structured house rules (HOS-2060), validated by `ExperiencePoliciesSchema` on every
         * write. Nullable with no default: an undeclared policy is absent, not
         * `false`. Migration 0194 added it and backfilled it from the fields and
         * catalog rows it replaced; those columns are dropped in release N+1.
         */
        policies: jsonb('policies').$type<ExperiencePolicies>(),
        // Jsonb grouped columns (matching venue / accommodation pattern)
        contactInfo: jsonb('contact_info').$type<ContactInfo>(),
        socialNetworks: jsonb('social_networks').$type<SocialNetwork>(),
        /**
         * Weekly opening hours — keyed by day name with open/close time strings.
         * Stored as jsonb on the main table (same choice as venue — no separate hours table).
         */
        openingHours: jsonb('opening_hours').$type<Record<string, unknown>>(),
        /**
         * Embedded videos for the listing (HOS-372).
         *
         * Deliberately its OWN column rather than rows in `experience_media`: a video is
         * an external YouTube/Vimeo URL pasted into a form, not an uploaded asset. It
         * cannot be orphaned in Cloudinary and has no per-operation persistence problem,
         * so a relational row would only add dead columns (`public_id`, `is_featured`,
         * file moderation) without solving anything.
         *
         * Photos live in `experience_media`; the `media` column above is being retired.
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
         * `visibility-boost-experience-*` addon purchase grants an active
         * FEATURED_LISTING entitlement for THIS listing. Written only by the
         * billing sync primitives, never by admin curation. Since HOS-1419
         * dropped the admin-curated `is_featured` column it is the ONLY featuring
         * source: the public `isFeatured` value is derived from it in the PUBLIC
         * routes only (`resolvePublicIsFeatured`).
         *
         * **Only one source feeds it, unlike accommodation.** No experience plan
         * grants FEATURED_LISTING (the experience entitlement config grants
         * EDIT/PUBLISH/VIEW_BASIC_STATS per vertical and nothing else), so this
         * column has exactly one writer — the addon — where accommodation has
         * two (plan owner-wide + addon per-listing).
         *
         * ---
         * ## Why a denormalized column rather than deriving on read
         *
         * The honest argument FOR deriving (joining
         * `featured_listing_addon_grants` → `billing_addon_purchases` per public
         * read) is not performance: **a derived value cannot desync**, while this
         * column needs sync primitives and a reconcile cron — more code, and more
         * surface where the stored state can lie.
         *
         * It still loses because `accommodations` already denormalizes: deriving
         * here would leave TWO mechanisms answering one question, the asymmetry
         * HOS-1257 exists to close. The full argument, and the note that the
         * right future question is "should BOTH derive?", is recorded once on
         * `venues.featuredByEntitlement`.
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
        /** Per-dimension review aggregates, `{ average, count }` (HOS-3255). */
        rating: jsonb('rating').$type<Record<string, unknown>>(),
        // Full audit (mirrors venue)
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        experiences_business_lines_valid: check(
            'experiences_business_lines_valid',
            sql`cardinality(${table.businessLines}) >= 1 AND ${table.businessLines} <@ ARRAY[${quotedList(BUSINESS_LINES.experience.map(({ value }) => value))}]::text[]`
        ),
        experiences_business_lines_gin_idx: index('experiences_business_lines_gin_idx').using(
            'gin',
            table.businessLines
        ),
        experiences_destinationId_idx: index('experiences_destinationId_idx').on(
            table.destinationId
        ),
        // HOS-1641 (V6.9b): public and per-destination reads filter on
        // `publication_status = 'PUBLISHED'`; these replace the visibility indexes.
        experiences_publicationStatus_idx: index('experiences_publicationStatus_idx').on(
            table.publicationStatus
        ),
        experiences_destinationId_publicationStatus_idx: index(
            'experiences_destinationId_publicationStatus_idx'
        ).on(table.destinationId, table.publicationStatus),
        // HOS-1286: parallel index for featuredByEntitlement — see the twin on
        // `venues` and the accommodations pair it mirrors.
        experiences_featuredByEntitlement_idx: index('experiences_featuredByEntitlement_idx').on(
            table.featuredByEntitlement
        ),
        // HOS-3048: index for admin verified-badge queries/filters.
        experiences_isVerified_idx: index('experiences_isVerified_idx').on(table.isVerified),
        experiences_type_idx: index('experiences_type_idx').on(table.type),
        experiences_ownerId_idx: index('experiences_ownerId_idx').on(table.ownerId),
        experiences_deletedAt_idx: index('experiences_deletedAt_idx').on(table.deletedAt),
        // Composite: owner + soft-delete (mirrors venue pattern)
        experiences_ownerId_deletedAt_idx: index('experiences_ownerId_deletedAt_idx').on(
            table.ownerId,
            table.deletedAt
        )
    })
);

export const experiencesRelations = relations(experiences, ({ one, many }) => ({
    owner: one(users, {
        fields: [experiences.ownerId],
        references: [users.id]
    }),
    createdBy: one(users, {
        fields: [experiences.createdById],
        references: [users.id]
    }),
    updatedBy: one(users, {
        fields: [experiences.updatedById],
        references: [users.id]
    }),
    deletedBy: one(users, {
        fields: [experiences.deletedById],
        references: [users.id]
    }),
    destination: one(destinations, {
        fields: [experiences.destinationId],
        references: [destinations.id]
    }),
    amenities: many(rExperienceAmenity, { relationName: 'experienceToAmenity' }),
    features: many(rExperienceFeature, { relationName: 'experienceToFeature' }),
    reviews: many(experienceReviews),
    faqs: many(experienceFaqs)
}));

/** Type-inferred insert type for experiences rows. */
export type InsertExperience = typeof experiences.$inferInsert;
/** Type-inferred select type for experiences rows. */
export type SelectExperience = typeof experiences.$inferSelect;
