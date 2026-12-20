import { z } from 'zod';
import { PromotionWindowSchema } from '../ownerPromotion/owner-promotion.venue.schema.js';

/** Presence-only venue promotion summary attached to public cards. */
export const VenuePromoBadgeSchema = z.object({
    hasPromo: z.literal(true),
    vipOnly: z.boolean(),
    /** HOS-2589 D-6: at least one active «Para todos» promotion («Promo» badge). */
    hasFreePromotion: z.boolean().optional(),
    /** HOS-2589 D-6: at least one active «Solo VIP» promotion («VIP» badge). */
    hasVipPromotion: z.boolean().optional(),
    hasUnscheduled: z.boolean(),
    windows: z.array(PromotionWindowSchema).max(10)
});
export type VenuePromoBadge = z.infer<typeof VenuePromoBadgeSchema>;

import { VENUE_BUSINESS_LINE_VALUES } from '../../catalog/business-lines.js';
import { ContactInfoReadSchema } from '../../common/contact.schema.js';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import {
    ListingAmenityPublicSchema,
    ListingFeaturePublicSchema
} from '../../common/listing-catalog.schema.js';
import { LocationExceptionOwnerViewSchema } from '../../common/location-rule.schema.js';
import { BaseMediaObjectSchema } from '../../common/media.schema.js';
import { PostalAddressReadSchema } from '../../common/postal-address.schema.js';
import { ListingHostedVideoPublicFields } from '../accommodation/accommodation-video-asset.schema.js';
import { AmenityRelationAttributesSchema } from '../amenity/amenity.schema.js';
import { VenueBirthdayBenefitPublicSchema } from '../venue-reservation/venue-birthday-benefit.schema.js';
import { VenueDailySpecialPublicSchema } from './subtypes/venue.daily-special.schema.js';
import { VenueEventPublicFeaturedSchema } from './subtypes/venue.event.schema.js';
import { VenueMenuSectionPublicSchema } from './subtypes/venue.menu.schema.js';
import { VenueSchema } from './venue.schema.js';

/**
 * venue Access Schemas — Three-Tier Response Projection
 *
 * Mirrors the same pick/omit discipline as `accommodation.access.schema.ts`:
 * - **Public** — only fields safe for unauthenticated visitors.
 * - **Protected** — extends public with fields for authenticated users / owners.
 * - **Admin** — the full schema, with all fields including admin-internal data.
 */

// ============================================================================
// PUBLIC ACCESS SCHEMA
// ============================================================================

/**
 * PUBLIC contactInfo shape for a venue (HOS-2042).
 *
 * Mirrors `ExperiencePublicContactInfoSchema`: a deliberately NARROW
 * allow-list of the business channels (`workEmail`, `workPhone` (the
 * landline), `mobilePhone`, `website`). Zod object schemas strip unknown
 * keys, so `homePhone`, `personalEmail`, `whatsapp` and the preference keys
 * never leave the API, and the shape stays fail-closed if `contact_info`
 * grows a key. `whatsapp` is excluded for the same viewer-gating reason as on
 * the other verticals (HOS-19).
 *
 * Plain `.nullish()` strings with no format assertion: read is a superset of
 * write (HOS-190), so a legacy phone must never 500 a public page.
 */
export const VenuePublicContactInfoSchema = z.object({
    workEmail: z.string().nullish(),
    workPhone: z.string().nullish(),
    mobilePhone: z.string().nullish(),
    website: z.string().nullish()
});

/**
 * PUBLIC WhatsApp contact of a venue (HOS-2256 section 7.8, OQ-8).
 *
 * A SEPARATE derived field and not a `whatsapp` key of
 * {@link VenuePublicContactInfoSchema}: that schema stays a fail-closed
 * allow-list that never names the number (HOS-1076 / HOS-2042), so a new
 * `contact_info` key or a future refactor cannot publish it by accident. The
 * number is never published here (HOS-2709).
 *
 * - `{ mode: 'LOGGED_IN_ONLY' }`: NO number. The web renders the button
 *   and an island asks the protected endpoint for the number. The only variant
 *   the API emits.
 * - `{ mode: 'PUBLIC', number }`: HISTORIC. Kept readable so an old cached
 *   payload still parses; the API never emits it and the web never renders it.
 * - absent: no button (no usable number stored).
 */
export const VenuePublicWhatsappSchema = z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('PUBLIC'), number: z.string().min(1) }),
    z.object({ mode: z.literal('LOGGED_IN_ONLY') })
]);

/** TypeScript type for {@link VenuePublicWhatsappSchema}. */
export type VenuePublicWhatsapp = z.infer<typeof VenuePublicWhatsappSchema>;

/**
 * PUBLIC ACCESS SCHEMA
 *
 * Contains only the minimum data safe to expose to unauthenticated users.
 * Used for public listing and detail pages.
 *
 * - Omits: adminInfo, ownerId, audit internals. `contactInfo` is re-added
 *   through `.extend()` as the narrowed {@link VenuePublicContactInfoSchema}.
 * - The `richDescription` field is re-added via `.extend()` because it follows
 *   the same entitlement-by-omission gate as in the accommodation schema:
 *   the service strips it server-side for non-entitled owners before
 *   calling `stripWithSchema`, so schema presence is safe.
 */
export const VenuePublicSchema = VenueSchema.pick({
    // Identification
    id: true,
    slug: true,
    name: true,
    type: true,

    // Content
    summary: true,
    description: true,
    // HOS-3048: the verification badge. The public projector removes it unless the owner's plan
    // grants HAS_VERIFICATION_BADGE (the `verification` trait of `basicInfo`); the default then
    // reads as `false`.
    isVerified: true,

    // I18n translations
    nameI18n: true,
    summaryI18n: true,
    descriptionI18n: true,

    // venue-specific public fields
    priceRange: true,
    menuUrl: true,
    // HOS-895 PR2 — the uploaded photo/PDF alternative is now a `-pro`/
    // `-premium` capability (owner decision, 2026-09-02; PR1 shipped it
    // ungated). The COLUMN stays picked here — it is still owner-writable data
    // — but the public `getBySlug` route nulls both fields out live, before
    // this schema is reached, when the owner's CURRENT plan does not grant
    // `MANAGE_VENUE_MENU` (see `resolveOwnerGrantsvenueMenuManagement`
    // in `@repo/service-core`). Schema presence is safe for the same reason
    // `richDescription`'s entitlement-by-omission gate is: the service strips
    // it server-side before `stripWithSchema`, so a not-entitled owner's row
    // never carries a truthy value out. `menuFilePublicId` stays out: it is the
    // provider handle used to delete the asset, not content.
    menuFileUrl: true,
    menuFileKind: true,

    // Destination reference
    destinationId: true,

    // Structured postal address (HOS-2189). A venue is a business open to the
    // public, so unlike an accommodation the full address is public data.
    location: true,

    // Media (public safe)
    media: true,
    videos: true,

    // Review aggregates (public)
    averageRating: true,
    reviewsCount: true,
    rating: true,

    // No publication state here (HOS-1641): every listing a stranger can read
    // is PUBLISHED, so exposing it would say nothing.

    // SEO (public)
    seo: true,

    // Tags (public)
    tags: true,

    // Social networks (public — restaurant contact info at owner discretion)
    socialNetworks: true,

    // Opening hours (public)
    openingHours: true,

    // nightInfo (public, HOS-1849 / 4.5). Presence is decided by the public
    // projector: when the section is not `available` it removes all seven
    // fields, so this pick is safe and the web reads their absence as "do not
    // render". `entryPriceUpdatedAt` is server-managed but still public data.
    entryKind: true,
    entryNoteI18n: true,
    entryPriceFrom: true,
    entryPriceUpdatedAt: true,

    // HOS-2060: structured house rules. Owned by the always-available
    // `amenities` catalog section, so the public projector never removes it.
    policies: true
}).extend({
    /**
     * Narrowed business contact channels (HOS-2042). Nullish: a venue that
     * never filled the contact block, or a payload cached before this field
     * existed, simply has none.
     */
    contactInfo: VenuePublicContactInfoSchema.nullish(),
    /**
     * WhatsApp button state (HOS-2256), derived by the public route from the
     * stored number. Never carries the number (HOS-2709). See {@link VenuePublicWhatsappSchema}.
     */
    whatsapp: VenuePublicWhatsappSchema.optional(),
    /**
     * Public featured state. Not a column: since HOS-1419 dropped the
     * admin-curated `is_featured` it is derived in the public routes from
     * `featuredByEntitlement` (`resolvePublicIsFeatured`), which itself is never
     * exposed here. Defaults to `false` for a read that did not derive it.
     */
    isFeatured: z.boolean().default(false),
    ...ListingHostedVideoPublicFields,
    /** HOS-2189 read overlay: stored address strings may predate today's write bounds. */
    location: PostalAddressReadSchema.nullish(),
    /**
     * Server-resolved fact for the `nightInfo` heading (DEC-FAC-050, HOS-1849):
     * true when more than one of the listing's business lines owns a section
     * that is not `absent`. The web component asks this and never compares
     * business lines (G-FAC-03). Optional because list reads of other
     * verticals never derive it.
     */
    multiLine: z.boolean().optional(),
    /**
     * Server-resolved state of the sections a review dimension is bound to
     * (DEC-FAC-072, HOS-1866 / 6.6). Only the bound sections are published, and
     * only `absent` or `available`: a `locked` section is published as
     * `available` so the public, cacheable page never reveals the owner's plan.
     * The web offers a bound dimension unless its section is `absent` and never
     * compares business lines (G-FAC-03). Optional because a payload cached
     * before this field shipped, or a list read of another vertical, never
     * derives it; absent means "unknown", not "all sections available".
     */
    reviewSectionStates: z
        .record(z.string(), z.object({ state: z.enum(['absent', 'available']) }))
        .optional(),
    /**
     * Rich-text (markdown) variant of the description for entitled owners.
     * Must survive serialization so the web client can switch between rich
     * and plain rendering. The entitlement-by-omission gate runs BEFORE
     * stripWithSchema, so schema presence is safe; omission is the protection.
     */
    richDescription: z
        .string()
        .max(5000, { message: 'zodError.listing.richDescription.max' })
        .nullish(),
    /**
     * Override picked `media` to use `BaseMediaObjectSchema` (without any
     * server-managed internal fields). Mirrors the accommodation pattern.
     */
    media: BaseMediaObjectSchema.nullish(),
    /** ISO 8601 creation date (for "Nuevo" badge). */
    createdAt: z.union([z.string(), z.date()]).nullish(),
    /** Public owner data from users table JOIN. No sensitive fields. */
    owner: z
        .object({
            id: z.string().uuid(),
            name: z.string().nullish(),
            displayName: z.string().nullish(),
            firstName: z.string().nullish(),
            lastName: z.string().nullish(),
            image: z.string().nullish(),
            createdAt: z.union([z.string(), z.date()]).nullish()
        })
        .nullish(),
    /** Active FAQs only (lifecycleState = 'ACTIVE', deletedAt IS NULL). */
    faqs: z
        .array(
            z.object({
                id: z.string().uuid(),
                question: z.string(),
                answer: z.string(),
                // HOS-117: localized FAQ text (nullable until translations are written).
                questionI18n: I18nTextSchema.nullish(),
                answerI18n: I18nTextSchema.nullish(),
                category: z.string().nullable(),
                // HOS-962: whether agent channels (AI chat, the Markdown twin) may
                // use this FAQ. Absent on rows that predate the flag (reads as `true`).
                isUsableByAi: z.boolean().optional()
            })
        )
        .optional(),
    /**
     * Destination relation (populated by findAllWithRelations in public search
     * and by findOneWithRelations on detail views).
     * Nullish: a listing may reference an unresolvable destination FK in edge cases.
     * Used by the web card transform to show the destination name without an N+1.
     */
    destination: z
        .object({
            id: z.string().uuid(),
            name: z.string(),
            slug: z.string()
        })
        .nullish(),
    /**
     * Amenities the owner ticked, joined with the shared catalog (HOS-1072).
     *
     * Populated by the public `getBySlug` route only, which is why this is
     * `.optional()` rather than defaulted: a list payload that never ran the
     * join must say "not loaded", not "this venue has none". Absent and empty
     * are different facts and the card grid renders nothing for either.
     */
    amenities: z.array(ListingAmenityPublicSchema).optional(),
    /** Features the owner ticked, joined with the shared catalog (HOS-1072). */
    features: z.array(ListingFeaturePublicSchema).optional(),
    /**
     * The structured carta's sections and dishes (HOS-895 PR2), joined from
     * `venue_menu_sections` / `venue_menu_items`.
     *
     * Populated by the public `getBySlug` route only — same reason `amenities`
     * / `features` are `.optional()` rather than defaulted: a payload that
     * never ran the join must say "not loaded", not "this venue has none".
     *
     * Empty (not omitted) when the owner's current plan does not grant
     * `MANAGE_VENUE_MENU` — a downgraded owner's previously-typed carta is
     * withheld the same way `menuFileUrl` is (see the field's comment above),
     * even though the ROWS are not deleted.
     *
     * Each section/item's `nameI18n`/`descriptionI18n` (HOS-1043) are withheld
     * INDEPENDENTLY, on the narrower `MULTILINGUAL_VENUE_MENU` key —
     * `null` on both when the plan does not grant it, the same live-read
     * mechanism `photoUrl` uses for `MENU_ITEM_PHOTOS`. See
     * `venue.menu.schema.ts` for the full mechanism.
     */
    menuSections: z.array(VenueMenuSectionPublicSchema).optional(),
    /**
     * The menú del día (HOS-1041), joined from `venue_daily_specials`.
     *
     * Populated by the public `getBySlug` route only, and — unlike every other
     * joined array on this schema — **already filtered by the validity window**
     * before it gets here. The route asks for the specials valid on TODAY (in
     * the AR market timezone), so a consumer never has to know a window exists:
     * what arrives is what is on offer right now, and an elapsed special is
     * indistinguishable from one that was never written.
     *
     * Empty (not omitted) when the owner's current plan does not grant
     * `MANAGE_VENUE_DAILY_SPECIAL` — withheld live, exactly like
     * `menuSections`, without the rows being deleted.
     */
    dailySpecials: z.array(VenueDailySpecialPublicSchema).optional(),
    /**
     * The venue's own agenda (HOS-1042), read from `venue_events`.
     *
     * `.optional()` on exactly the terms `menuSections` is, and withheld on
     * exactly the terms it is: absent when the payload never ran the read,
     * absent when the owner's CURRENT plan does not grant
     * `MANAGE_VENUE_EVENTS`. A downgraded owner's already-typed agenda
     * stays in the database and stops being published — the rows are not
     * deleted (see `resolveOwnervenuePlanEntitlements` in
     * `@repo/service-core`).
     *
     * Named `venueEvents` and not `events` deliberately. `events` is the
     * platform's DESTINATION agenda — a festival, a popular fiesta — and a
     * venue payload carrying a field by that name would read, to every
     * consumer that already knows the other one, as the wrong thing.
     */
    venueEvents: z.array(VenueEventPublicFeaturedSchema).optional(),
    /** Presence-only card badge; reveals neither promotion titles nor benefits. */
    promoBadge: VenuePromoBadgeSchema.optional(),
    /**
     * HOS-2275: whether the public page shows the "Reservar" button. True only when
     * the owner's plan grants `venue_reservations`, the venue offers the section for
     * its business lines AND the owner has reservations switched on. A bare boolean:
     * it never says which of those held, so it cannot reveal the plan. Optional
     * because a payload cached before this field shipped never carries it.
     */
    reservationsEnabled: z.boolean().optional(),
    /**
     * HOS-2266: whether the public page shows the "Seguir" and "Avisame" buttons. True
     * only when the owner's plan grants `venue_event_notifications`. A bare boolean: it
     * never names the plan nor the key, so it cannot reveal either. Optional because a
     * payload cached before this field shipped never carries it.
     */
    notificationsEnabled: z.boolean().optional(),
    /**
     * HOS-2275: the reservation kinds the venue offers (`TABLE` for a food line, `VIP`
     * for a nightlife line), in that order. Empty unless the plan half of
     * `reservationsEnabled` holds, so it never reveals the plan either. Optional for the
     * same reason as `reservationsEnabled`.
     */
    reservationKinds: z.array(z.enum(['TABLE', 'VIP'])).optional(),
    /**
     * HOS-2277: whether the booking form offers "Es un grupo". True only when
     * `reservationsEnabled` holds AND the venue allows groups AND the owner's plan
     * has the group key. A bare boolean, so it cannot reveal the plan. Optional for
     * the same reason as `reservationsEnabled`.
     */
    groupReservationsEnabled: z.boolean().optional(),
    /**
     * HOS-2278: the "Festejá tu cumple acá" sign. Present only while the benefit is
     * active and the owner's plan has the group key; `null` or absent otherwise, so
     * it cannot reveal the plan. Optional for the same reason as `reservationsEnabled`.
     */
    birthdayBenefit: VenueBirthdayBenefitPublicSchema.nullable().optional()
});

/**
 * PUBLIC LIST-ITEM schema for a venue (HOS-2042).
 *
 * The detail projection ({@link VenuePublicSchema}) publishes the narrowed
 * business `contactInfo`; list responses (`GET /public/venues` and
 * `GET /public/venues/destination/:id`) must NOT, per owner decision: contact
 * channels are a detail-page concern and a list would bulk-expose them. Built
 * by omission so every other public field stays identical between the two.
 */
export const VenuePublicListItemSchema = VenuePublicSchema.omit({ contactInfo: true });

/** TypeScript type for {@link VenuePublicListItemSchema}. */
export type VenuePublicListItem = z.infer<typeof VenuePublicListItemSchema>;

/** TypeScript type for {@link VenuePublicSchema}. */
export type VenuePublic = z.infer<typeof VenuePublicSchema>;

// ============================================================================
// PROTECTED ACCESS SCHEMA
// ============================================================================

/**
 * PROTECTED ACCESS SCHEMA
 *
 * Contains data for authenticated users, including ownership and contact info.
 * Used for user dashboards and owner views.
 */
export const VenueProtectedSchema = VenueSchema.pick({
    // All public fields
    id: true,
    slug: true,
    name: true,
    type: true,
    summary: true,
    description: true,
    // HOS-3048: read-only for the owner; only the admin verify action writes it.
    isVerified: true,
    // i18n translations — owner-editable, must round-trip to the owner editor
    // (SPEC-253). Without these the protected getById strips them and the editor
    // re-opens with empty TranslationPanel fields.
    nameI18n: true,
    summaryI18n: true,
    descriptionI18n: true,
    richDescriptionI18n: true,
    // HOS-1286: the owner's own editor sees the featuring source under its own
    // name, like the accommodation protected tier. Never added to the PUBLIC
    // pick — public reads get it derived under `isFeatured` and nothing else.
    featuredByEntitlement: true,
    destinationId: true,
    // HOS-2189: structured postal address, round-tripped to the owner editor.
    location: true,
    media: true,
    videos: true,
    averageRating: true,
    reviewsCount: true,
    rating: true,
    seo: true,
    tags: true,
    priceRange: true,
    menuUrl: true,
    menuFileUrl: true,
    menuFileKind: true,
    openingHours: true,
    // HOS-1846: the nightInfo section, read by the owner editor (sub-spec 5).
    // Public exposure is HOS-1849 (4.5) and deliberately not added here.
    entryKind: true,
    entryNoteI18n: true,
    entryPriceFrom: true,
    entryPriceUpdatedAt: true,
    // HOS-2060: structured house rules, round-tripped to the owner editor.
    policies: true,

    // Protected: ownership
    ownerId: true,

    // Contact info (nested object with email, phone, website)
    contactInfo: true,
    // HOS-2256: the owner reads back who may see the WhatsApp button.
    whatsappVisibility: true,

    // Social networks
    socialNetworks: true,

    // Publication state (for owners, HOS-1641): the six `PublicationStatusEnum`
    // values, written only by the PB publication transitions.
    publicationStatus: true,

    // FAQs
    faqs: true,

    // Basic audit (created/updated dates)
    createdAt: true,
    updatedAt: true
}).extend({
    /**
     * Description relaxed on the read side so DRAFT listings with short
     * descriptions can still be fetched without tripping `min(20)`.
     */
    description: z.string().max(2000, { message: 'zodError.listing.description.max' }),
    /**
     * HOS-1748: a PURGED row blanks `summary`, so reads must accept it. Same read-side
     * relaxation as `description` (HOS-190 / SPEC-143 Finding #9); the minimum stays on
     * input and in `resolveListingCompleteness`.
     */
    summary: z.string().max(300, { message: 'zodError.listing.summary.max' }),
    /**
     * HOS-190: read⊇write — a persisted contactInfo (legacy phone format, missing
     * mobilePhone) must never 500 the response. Format stays strict on write.
     */
    contactInfo: ContactInfoReadSchema.nullish(),
    /** HOS-2189 read overlay: stored address strings may predate today's write bounds. */
    location: PostalAddressReadSchema.nullish(),
    /** Override picked `media` to exclude server-managed internal fields. */
    media: BaseMediaObjectSchema.nullish(),
    /** Rich-text description (protected visibility follows the same entitlement gate). */
    richDescription: z
        .string()
        .max(5000, { message: 'zodError.listing.richDescription.max' })
        .nullish(),
    /**
     * Currently-associated amenity catalog IDs (junction read-back, SPEC-249).
     * Populated by the protected getById route so the owner editor can seed
     * its amenity multi-select; omitted on tiers that do not load junctions.
     */
    amenityIds: z.array(z.string().uuid()).optional(),
    /** Currently-associated feature catalog IDs (junction read-back, SPEC-249). */
    featureIds: z.array(z.string().uuid()).optional(),
    /**
     * HOS-2061: declared relation attributes of the linked amenities
     * (junction read-back), so the owner editor seeds its scope/availability
     * controls. Only amenities with at least one declared value are listed.
     */
    amenityAttributes: z.array(AmenityRelationAttributesSchema).optional(),
    /**
     * HOS-1787 leaf 5.6 — the business lines this venue is assigned to.
     *
     * Read by the owner editor's basic-info section so the selector opens with
     * the listing's current state. Optional because not every protected read
     * loads the column (a partial projection must still parse); the DB column
     * itself is NOT NULL.
     */
    businessLines: z
        .array(
            z.enum(VENUE_BUSINESS_LINE_VALUES, {
                error: 'zodError.venue.businessLines.invalid'
            }),
            { error: 'zodError.venue.businessLines.invalidType' }
        )
        .optional(),
    /**
     * HOS-1810 — `true` when another PUBLISHED listing of the SAME owner occupies
     * this listing's address (the draft warning). A flag only: it never carries
     * the other listing's id, and a duplicate of another owner never sets it.
     */
    locationDuplicate: z.boolean().optional(),
    /**
     * HOS-2192 — the owner's side of the location exception: whether one is in
     * force and the latest request for the address the listing has now. Never
     * carries another listing's id.
     */
    locationException: LocationExceptionOwnerViewSchema.optional()
});

/** TypeScript type for {@link VenueProtectedSchema}. */
export type VenueProtected = z.infer<typeof VenueProtectedSchema>;

// ============================================================================
// ADMIN ACCESS SCHEMA
// ============================================================================

/**
 * ADMIN ACCESS SCHEMA
 *
 * Contains ALL fields including sensitive admin-only data.
 * Used for admin dashboard, moderation, and full management.
 * Essentially the full schema with a relaxed `description` read constraint.
 */
export const VenueAdminSchema = VenueSchema.extend({
    /**
     * Description relaxed on the read side so DRAFT listings can still be
     * fetched by the admin panel. See SPEC-143 Finding #9 (accommodation pattern).
     */
    description: z.string().max(2000, { message: 'zodError.listing.description.max' }),
    /**
     * HOS-1748: a PURGED row blanks `summary`, so reads must accept it. Same read-side
     * relaxation as `description` (HOS-190 / SPEC-143 Finding #9); the minimum stays on
     * input and in `resolveListingCompleteness`.
     */
    summary: z.string().max(300, { message: 'zodError.listing.summary.max' }),
    /** HOS-190: read⊇write lenient contactInfo (see venueProtectedSchema). */
    contactInfo: ContactInfoReadSchema.nullish(),
    /** HOS-2189 read overlay: stored address strings may predate today's write bounds. */
    location: PostalAddressReadSchema.nullish(),
    /**
     * HOS-1787 leaf 7.1 — the business lines the venue is assigned to.
     *
     * Declared here (and inherited by {@link VenueAdminListItemSchema}) so the
     * admin read paths do NOT strip the column: the response projection drops
     * every field the response schema does not declare, which made the admin
     * editor open empty and a save send `[]`. Optional for the same reason as
     * {@link VenueProtectedSchema.businessLines}: a partial projection must
     * still parse; the DB column itself is NOT NULL.
     */
    businessLines: z
        .array(
            z.enum(VENUE_BUSINESS_LINE_VALUES, {
                error: 'zodError.venue.businessLines.invalid'
            }),
            { error: 'zodError.venue.businessLines.invalidType' }
        )
        .optional()
});

/** TypeScript type for {@link VenueAdminSchema}. */
export type VenueAdmin = z.infer<typeof VenueAdminSchema>;

/**
 * Admin LIST-row schema: the full admin entity plus the eager-loaded `owner`
 * and `destination` relation summaries (the admin list query loads them via
 * `findAllWithRelations`). The base {@link VenueAdminSchema} only carries
 * the scalar FKs (`ownerId` / `destinationId`); without these relation fields
 * the response strips them and the admin grid can only show raw UUIDs. Both are
 * `nullish` because a freshly admin-created listing may not have an owner yet.
 */
export const VenueAdminListItemSchema = VenueAdminSchema.extend({
    destination: z
        .object({
            id: z.string().uuid(),
            name: z.string(),
            slug: z.string()
        })
        .nullish(),
    owner: z
        .object({
            id: z.string().uuid(),
            displayName: z.string().nullish(),
            firstName: z.string().nullish(),
            lastName: z.string().nullish(),
            email: z.string().nullish()
        })
        .nullish()
});

/** TypeScript type for {@link VenueAdminListItemSchema}. */
export type VenueAdminListItem = z.infer<typeof VenueAdminListItemSchema>;
