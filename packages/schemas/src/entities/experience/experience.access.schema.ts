import { z } from 'zod';
import { BUSINESS_LINES } from '../../catalog/business-lines.js';
import type { BusinessLineValue } from '../../catalog/listing-catalog.types.js';
import { ContactInfoReadSchema } from '../../common/contact.schema.js';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import {
    ListingAmenityPublicSchema,
    ListingFeaturePublicSchema
} from '../../common/listing-catalog.schema.js';
import { BaseMediaObjectSchema } from '../../common/media.schema.js';
import { ListingHostedVideoPublicFields } from '../accommodation/accommodation-video-asset.schema.js';
import { AmenityRelationAttributesSchema } from '../amenity/amenity.schema.js';
import { ExperiencePromoBadgeSchema } from '../ownerPromotion/owner-promotion.experience.schema.js';
import { ExperienceAdditionalDestinationSchema } from './experience.destinations.schema.js';
import { ExperienceAddressReadSchema, ExperienceSchema } from './experience.schema.js';

/**
 * Experience business-line values in catalog order, as the non-empty tuple
 * `z.enum` requires.
 *
 * Derived from {@link BUSINESS_LINES} so the protected response schema that
 * validates the persisted `business_lines` column cannot drift from the
 * catalog. Mirrors `VENUE_BUSINESS_LINE_VALUES`; the venue tuple cannot be
 * reused because it is narrowed to the venue union.
 */
const EXPERIENCE_BUSINESS_LINE_VALUES = BUSINESS_LINES.experience.map(
    (line) => line.value
) as unknown as readonly [BusinessLineValue<'experience'>, ...BusinessLineValue<'experience'>[]];

/**
 * Experience Access Schemas — Three-Tier Response Projection
 *
 * Mirrors the same pick/omit discipline as `venue.access.schema.ts`:
 * - **Public** — only fields safe for unauthenticated visitors.
 * - **Protected** — extends public with fields for authenticated users / owners.
 * - **Admin** — the full schema, with all fields including admin-internal data.
 */

// ============================================================================
// PUBLIC ACCESS SCHEMA
// ============================================================================

/**
 * PUBLIC ACCESS SCHEMA
 *
 * Contains only the minimum data safe to expose to unauthenticated users.
 * Used for public listing and detail pages (`/experiencias` and `/experiencias/:slug`).
 *
 * - Omits: adminInfo, ownerId, audit internals.
 * - Includes a NARROWED `contactInfo` (HOS-815) — see
 *   {@link ExperiencePublicContactInfoSchema} for the published subset.
 * - The `richDescription` field is re-added via `.extend()` because it follows
 *   the same entitlement-by-omission gate as in the venue schema:
 *   the service strips it server-side for non-entitled owners before
 *   calling `stripWithSchema`, so schema presence is safe.
 */
/**
 * The ONLY `contactInfo` keys an experience listing publishes to anonymous
 * visitors (HOS-815).
 *
 * Publishing a contact channel is required, not optional: the listing form
 * BLOCKS publication without a phone or an email, to protect the traveller
 * from a dead-end listing — and then the public tier omitted `contactInfo`
 * entirely, so the only contact affordance on the page was Hospeda's own
 * WhatsApp button. The traveller was left with no way to reach the provider.
 *
 * This is a deliberately NARROW allow-list rather than the full
 * `ContactInfoReadSchema`, and the narrowing is the security control: Zod
 * object schemas STRIP unknown keys, so any field not named here is dropped by
 * `stripWithSchema` before the payload leaves the API — fail-closed, and it
 * stays fail-closed if `contact_info` grows a new key.
 *
 * Included — the channels a provider fills in TO BE CONTACTED:
 *   - `workEmail`, `workPhone`, `mobilePhone`, `website`
 *
 * Deliberately EXCLUDED:
 *   - `personalEmail` / `homePhone` — collected as personal/administrative
 *     contact, not as the listing's published channel.
 *   - `whatsapp` — the WhatsApp NUMBER is read by signed-in visitors from a
 *     separate per-user protected endpoint (HOS-2709). This payload is
 *     shared-cached with no auth in the cache key, so emitting it here would
 *     serve the number to everyone. the accommodation `ListingContactBlock` excludes it
 *     for exactly the same reason.
 *   - `preferredEmail` / `preferredPhone` — internal routing preferences, not
 *     contact values.
 *
 * Types are `.nullish()` strings with NO format assertion, mirroring
 * `ContactInfoReadSchema` (HOS-190 read-superset-of-write): a legacy row
 * holding a phone the shared WRITE validator rejects must not 500 a public page.
 */
export const ExperiencePublicContactInfoSchema = z.object({
    workEmail: z.string().nullish(),
    workPhone: z.string().nullish(),
    mobilePhone: z.string().nullish(),
    website: z.string().nullish()
});

/**
 * Number-free WhatsApp marker of the PUBLIC experience payload (HOS-2709).
 *
 * Any signed-in visitor may read an experience's WhatsApp number, but only from
 * a per-user protected endpoint: this payload is shared-cached with no auth in
 * the key, so it says "there is a WhatsApp button" and NEVER carries the number.
 * Absent when the owner configured no usable number.
 */
export const ExperiencePublicWhatsappSchema = z.object({
    mode: z.literal('LOGGED_IN_ONLY')
});

/** TypeScript type for {@link ExperiencePublicWhatsappSchema}. */
export type ExperiencePublicWhatsapp = z.infer<typeof ExperiencePublicWhatsappSchema>;

/** TypeScript type for {@link ExperiencePublicContactInfoSchema}. */
export type ExperiencePublicContactInfo = z.infer<typeof ExperiencePublicContactInfoSchema>;

export const ExperiencePublicSchema = ExperienceSchema.pick({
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

    // Experience-specific public fields
    priceFrom: true,
    priceUnit: true,
    isPriceOnRequest: true,

    // Where the experience starts (HOS-1048). PUBLIC by owner decision: knowing
    // where you have to show up cannot be a paid feature — without it the ficha
    // does not do its job. The coordinates travel with the text because they are
    // the same fact expressed twice; what HOS-1049 gates is the MAP that draws
    // them and the how-to-get-there instructions, not the data.
    //
    // HOS-1049 honours that split verbatim: these three stay picked and ungated.
    // `meetingPointDirections` is deliberately NOT picked — it is re-declared in
    // the `.extend()` below as OPTIONAL, because the public route WITHHOLDS it
    // from a provider whose plan does not grant it, and a picked
    // `.default([])` array has no way to say "withheld" as opposed to "empty".
    meetingPoint: true,
    meetingPointLat: true,
    meetingPointLong: true,
    // HOS-806: the address is public on every tier, like the meeting point.
    location: true,

    // Practical ficha data (HOS-898 / HOS-1046 / HOS-1047 / HOS-1056). All four
    // are PUBLIC and none is entitlement-gated — owner decision (2026-09-01):
    // they ship from the basic tier.
    //
    // Their presence HERE is the whole point of the exercise. HOS-924 measured
    // the opposite case: a field the write validator accepts but this schema
    // omits gets dropped by `stripWithSchema` on the way out, so it is saved,
    // never shown, and nothing anywhere reports an error. A field added to the
    // editor and forgotten here would repeat that bug exactly.
    durationMinutes: true,
    seasonStart: true,
    seasonEnd: true,
    whatToBring: true,
    requirements: true,
    // HOS-2060: structured house rules, public like the ficha fields above.
    policies: true,

    // Subscription visibility gate

    // Destination reference
    destinationId: true,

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

    // Social networks (public — contact info at owner discretion)
    socialNetworks: true,

    // Opening hours (public)
    openingHours: true
}).extend({
    /**
     * Public featured state. Not a column: since HOS-1419 dropped the
     * admin-curated `is_featured` it is derived in the public routes from
     * `featuredByEntitlement` (`resolvePublicIsFeatured`), which itself is never
     * exposed here. Defaults to `false` for a read that did not derive it.
     */
    isFeatured: z.boolean().default(false),
    ...ListingHostedVideoPublicFields,
    /** HOS-3255: applicable review dimension ids, in display order. See the venue schema. */
    reviewDimensions: z.array(z.string()).optional(),
    /** HOS-806: read⊇write lenient address (legacy bounds must never 500 a read). */
    location: ExperienceAddressReadSchema.nullish(),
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
     * HOS-815: the publishable contact channels, narrowed by
     * {@link ExperiencePublicContactInfoSchema}. See that schema for which keys
     * are published and why the rest are not.
     */
    contactInfo: ExperiencePublicContactInfoSchema.nullish(),
    /** HOS-2709: number-free WhatsApp marker; see {@link ExperiencePublicWhatsappSchema}. */
    whatsapp: ExperiencePublicWhatsappSchema.optional(),
    /**
     * Override picked `media` to use `BaseMediaObjectSchema` (without any
     * server-managed internal fields). Mirrors the venue pattern.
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
    destination: z.object({ id: z.string().uuid(), name: z.string(), slug: z.string() }).nullish(),
    /**
     * Amenities the provider ticked, joined with the shared catalog (HOS-1072).
     *
     * This is where "incluye transporte", "incluye guía" and the rest of the
     * eight `*_included` catalog rows finally reach a reader: they were
     * storable, editable and typed long before anything rendered them.
     *
     * Populated by the public `getBySlug` route only, which is why this is
     * `.optional()` rather than defaulted: a list payload that never ran the
     * join must say "not loaded", not "this experience includes nothing".
     */
    amenities: z.array(ListingAmenityPublicSchema).optional(),
    /** Features the provider ticked, joined with the shared catalog (HOS-1072). */
    features: z.array(ListingFeaturePublicSchema).optional(),
    /**
     * How to GET to the meeting point (HOS-1049) — the paid half.
     *
     * `.optional()` and NOT defaulted, unlike the `.default([])` shape the base
     * schema gives this column: `undefined` here means WITHHELD (the provider's
     * plan does not grant `manage_experience_directions`), which is a different
     * fact from "they wrote none". Same convention `menuSections` uses on
     * `venuePublicSchema`, and for the same reason.
     *
     * The rows are never deleted on a downgrade — the public route re-reads the
     * CURRENT subscription and simply stops emitting them.
     */
    meetingPointDirections: z.array(z.string()).optional(),
    /**
     * Whether the provider's CURRENT experience plan grants the how-to-get-there
     * presentation (HOS-1049) — BOTH the instructions above and the map drawn
     * from `meetingPointLat`/`meetingPointLong`.
     *
     * A separate flag rather than "the map renders when there are directions":
     * the two halves are one entitlement but they are filled in independently,
     * and an entitled provider who pinned the spot without typing a word must
     * still get their map. Conversely the coordinates ship to EVERYONE
     * (HOS-1048, deliberately not moved to the paid side), so without this flag
     * the page could not tell an entitled provider from an unentitled one and
     * would draw the paid map for both.
     *
     * `.optional()` because list payloads never resolve it — only the two
     * public detail routes do.
     */
    meetingPointDirectionsEnabled: z.boolean().optional(),
    /** HOS-2705: presence-only promotion summary, attached to list and detail payloads. */
    promoBadge: ExperiencePromoBadgeSchema.optional()
});

/**
 * PUBLIC LIST-ITEM schema for an experience (HOS-2200).
 *
 * The detail projection ({@link ExperiencePublicSchema}) publishes the narrowed
 * business `contactInfo`; list responses (`GET /public/experiences` and
 * `GET /public/experiences/destination/:id`) must NOT, per owner decision:
 * contact channels are a detail-page concern and a list would let anyone
 * harvest phone numbers in bulk. Built by omission so every other public field
 * stays identical between the two. Mirrors `VenuePublicListItemSchema`.
 */
export const ExperiencePublicListItemSchema = ExperiencePublicSchema.omit({ contactInfo: true });

/** TypeScript type for {@link ExperiencePublicListItemSchema}. */
export type ExperiencePublicListItem = z.infer<typeof ExperiencePublicListItemSchema>;

/** TypeScript type for {@link ExperiencePublicSchema}. */
export type ExperiencePublic = z.infer<typeof ExperiencePublicSchema>;

// ============================================================================
// PROTECTED ACCESS SCHEMA
// ============================================================================

/**
 * PROTECTED ACCESS SCHEMA
 *
 * Contains data for authenticated users, including ownership and contact info.
 * Used for owner dashboards and EXPERIENCE_OWNER views.
 */
export const ExperienceProtectedSchema = ExperienceSchema.pick({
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
    media: true,
    videos: true,
    averageRating: true,
    reviewsCount: true,
    rating: true,
    seo: true,
    tags: true,
    priceFrom: true,
    priceUnit: true,
    isPriceOnRequest: true,
    openingHours: true,
    // HOS-1048: owner-editable, so it must round-trip to the owner editor —
    // omitting it here would make the form re-open with the field blank and
    // silently clear the meeting point on the next save.
    meetingPoint: true,
    meetingPointLat: true,
    meetingPointLong: true,
    // HOS-806: owner-editable, so it must round-trip to the owner editor.
    location: true,
    // HOS-1049: owner-editable too, and picked here UNCONDITIONALLY — the
    // protected tier is the owner reading their own row, so it round-trips even
    // for a provider whose plan no longer grants the entitlement. Withholding it
    // here would make the editor re-open blank and the next save would silently
    // erase instructions the owner is one upgrade away from publishing again.
    // The public tier is where it is withheld; this one is not public.
    meetingPointDirections: true,
    // HOS-898 / HOS-1046 / HOS-1047 / HOS-1056: owner-editable, so they must
    // round-trip to the owner editor for the same reason the meeting point
    // does — a field the form cannot read back re-opens blank and the next save
    // clears it silently.
    durationMinutes: true,
    seasonStart: true,
    seasonEnd: true,
    acceptsReservations: true,
    whatToBring: true,
    requirements: true,
    // HOS-2060: structured house rules, round-tripped to the owner editor.
    policies: true,

    // Protected: ownership
    ownerId: true,

    // Contact info (nested object with email, phone, website)
    contactInfo: true,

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
    /** HOS-806: read⊇write lenient address. */
    location: ExperienceAddressReadSchema.nullish(),
    contactInfo: ContactInfoReadSchema.nullish(),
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
    /** HOS-2640: the additional (non-primary) destinations, read back for the owner editor. */
    additionalDestinations: z.array(ExperienceAdditionalDestinationSchema).optional(),
    /** Currently-associated feature catalog IDs (junction read-back, SPEC-249). */
    featureIds: z.array(z.string().uuid()).optional(),
    /**
     * HOS-2061: declared relation attributes of the linked amenities
     * (junction read-back), so the owner editor seeds its scope/availability
     * controls. Only amenities with at least one declared value are listed.
     */
    amenityAttributes: z.array(AmenityRelationAttributesSchema).optional(),
    /**
     * HOS-1787 leaf 5.7 — the business lines this experience is assigned to.
     *
     * The shared publish gate (`resolveListingCompleteness`) requires
     * `businessLines`, but `ExperienceSchema` does not declare the column, so
     * without this projection the protected read strips it and the owner's hub
     * reports a missing field the experience editor cannot set. The DB column
     * is NOT NULL with a `cardinality(...) >= 1` CHECK; `.optional()` still
     * keeps a partial projection parsing, matching `VenueProtectedSchema`.
     */
    businessLines: z
        .array(
            z.enum(EXPERIENCE_BUSINESS_LINE_VALUES, {
                error: 'zodError.venue.businessLines.invalid'
            }),
            { error: 'zodError.venue.businessLines.invalidType' }
        )
        .optional(),
    /**
     * Whether the provider's CURRENT experience plan grants
     * `manage_experience_directions` (HOS-1049).
     *
     * The owner editor needs this to know whether to OFFER the directions
     * field, and the protected tier is the only place it can learn it: the
     * stored `meetingPointDirections` round-trip above says what was written,
     * never whether it may still be written. Without the flag the editor would
     * present the control to a `-basico` provider and collect a 403 on save —
     * a refusal the person only discovers after typing.
     *
     * `.optional()` because only the protected `getById` route resolves it; the
     * owner LIST route does not, and a missing flag must read as "not entitled"
     * rather than as permission.
     */
    meetingPointDirectionsEnabled: z.boolean().optional()
});

/** TypeScript type for {@link ExperienceProtectedSchema}. */
export type ExperienceProtected = z.infer<typeof ExperienceProtectedSchema>;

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
export const ExperienceAdminSchema = ExperienceSchema.extend({
    /**
     * Description relaxed on the read side so DRAFT listings can still be
     * fetched by the admin panel. See SPEC-143 Finding #9 (venue pattern).
     */
    description: z.string().max(2000, { message: 'zodError.listing.description.max' }),
    /**
     * HOS-1748: a PURGED row blanks `summary`, so reads must accept it. Same read-side
     * relaxation as `description` (HOS-190 / SPEC-143 Finding #9); the minimum stays on
     * input and in `resolveListingCompleteness`.
     */
    summary: z.string().max(300, { message: 'zodError.listing.summary.max' }),
    /** HOS-806: read⊇write lenient address. */
    location: ExperienceAddressReadSchema.nullish(),
    /** HOS-190: read⊇write lenient contactInfo (see ExperienceProtectedSchema). */
    contactInfo: ContactInfoReadSchema.nullish(),
    /** HOS-2640: the additional (non-primary) destinations, read back for the admin form. */
    additionalDestinations: z.array(ExperienceAdditionalDestinationSchema).optional(),
    /**
     * HOS-3889: linked amenity and feature ids (junction read-back). Only the admin
     * detail fills them; the form needs them because its save replaces the whole set.
     */
    amenityIds: z.array(z.string().uuid()).optional(),
    featureIds: z.array(z.string().uuid()).optional()
});

/** TypeScript type for {@link ExperienceAdminSchema}. */
export type ExperienceAdmin = z.infer<typeof ExperienceAdminSchema>;

/**
 * Admin LIST-row schema: the full admin entity plus the eager-loaded `owner`
 * and `destination` relation summaries (the admin list query loads them via
 * `findAllWithRelations`). The base {@link ExperienceAdminSchema} only carries
 * the scalar FKs (`ownerId` / `destinationId`); without these relation fields
 * the response strips them and the admin grid can only show raw UUIDs. Both are
 * `nullish` because a freshly admin-created listing may not have an owner yet.
 *
 * Mirrors `venueAdminListItemSchema`.
 */
export const ExperienceAdminListItemSchema = ExperienceAdminSchema.extend({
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

/** TypeScript type for {@link ExperienceAdminListItemSchema}. */
export type ExperienceAdminListItem = z.infer<typeof ExperienceAdminListItemSchema>;
