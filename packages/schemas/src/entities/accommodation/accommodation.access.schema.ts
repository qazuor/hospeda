import { z } from 'zod';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import { ApproximateLocationSchema } from '../../common/location.schema.js';
import { LocationExceptionOwnerViewSchema } from '../../common/location-rule.schema.js';
import { BaseMediaObjectSchema } from '../../common/media.schema.js';
import { ACCOMMODATION_FAMILIES } from '../../enums/accommodation-family.enum.js';
import { UNIT_NOUNS, UNIT_SALE_MODES } from '../../enums/accommodation-unit.enum.js';
import {
    AmenityAvailabilityEnumSchema,
    AmenityScopeEnumSchema,
    FeatureCategoryEnumSchema,
    PreferredContactEnumSchema
} from '../../enums/index.js';
import { OwnerUnitGroupWithUnitsSchema } from '../accommodation-unit/accommodation-unit.http.schema.js';
import { OwnerCommonAreasSchema } from '../accommodation-unit/common-area.http.schema.js';
import {
    PublicCommonAreaSchema,
    PublicUnitGroupSchema
} from '../accommodation-unit/public-unit.schema.js';
import { AmenityAdminSchema, AmenityProtectedSchema } from '../amenity/amenity.access.schema.js';
import { CityDestinationRefSchema } from '../destination/destination.refs.schema.js';
import { FeatureAdminSchema, FeatureProtectedSchema } from '../feature/feature.access.schema.js';
import { UserAdminSchema, UserProtectedSchema } from '../user/user.access.schema.js';
import { AccommodationLocationReadSchema } from './accommodation.location.schema.js';
import { AccommodationReadSlugSchema, AccommodationSchema } from './accommodation.schema.js';
import { AccommodationHostedVideoPublicSchema } from './accommodation-video-asset.schema.js';
import { AccommodationPriceReadSchema } from './subtypes/accommodation.price.schema.js';

// ============================================================================
// READ⊇WRITE LENIENT SHAPES (HOS-190)
// ============================================================================
//
// The response/access schemas below are stripped against the actual stored row
// by `stripWithSchema` (apps/api/src/utils/response-helpers.ts), which
// FAIL-CLOSES to HTTP 500 when a stored value does not satisfy the declared
// schema. Every long-text/JSONB column on `accommodations` (`name`, `summary`,
// `description`, `seo`, `contact_info`, `social_networks`, `location`, `price`)
// is an unconstrained Postgres `text`/`jsonb` — nothing but Zod has ever gated
// what landed there, so legacy rows, imports, and admin/cron writes can hold
// values stricter than today's bounds would allow. A single such value used to
// 500 the owner's GET and lock them out of editing the ENTIRE accommodation
// (and 500 the public page). This mirrors the profile fix and extends the
// existing SPEC-143 Finding #9 `slug`/`description` read-relaxation precedent:
// the RESPONSE asserts type + presence only for these free-form fields; content
// bounds (length, phone/URL format, price positivity) stay enforced on the
// WRITE path (the domain `updateSchema`/`createSchema` gate in BaseCrudService).

/** SEO read shape — drops title/description length bounds (host cannot even edit SEO, so a legacy value is un-self-healable). */
const AccommodationSeoReadSchema = z
    .object({ title: z.string().optional(), description: z.string().optional() })
    .strip();

/**
 * Contact read shape — phones/emails/website as plain strings (legacy
 * local-format AR phones like `0223-155-1234` are extremely common and lack the
 * `+` the write regex requires).
 *
 * Every key is `.nullish()`, not `.optional()`, and that half is HOS-375 rather
 * than HOS-190. `accommodations.contact_info` is a MERGEABLE JSONB column
 * (`AccommodationModel.mergeableJsonbColumns`), so an omitted key now means
 * "leave the stored value alone" and CLEARING a key is an explicit `null` — the
 * write side already accepts it (`ContactInfoSchema.partial().nullish()` in
 * `accommodation.crud.schema.ts`). That JSON null is then what comes BACK on
 * every subsequent read, and this shape is applied by `stripWithSchema`, which
 * FAIL-CLOSES to HTTP 500. A read shape still saying `string | undefined` would
 * turn one cleared field into a permanent 500 on the owner's own
 * `GET /protected/accommodations/:id` — and, because `createPaginatedResponse`
 * strips per item, one poisoned row would 500 an ENTIRE admin/protected list
 * page. The admin could not even repair it, since the edit page is one of the
 * 500s. This is the local twin of the shared `ContactInfoReadSchema`; read ⊇
 * write is not optional here.
 */
const AccommodationContactInfoReadSchema = z.object({
    personalEmail: z.string().nullish(),
    workEmail: z.string().nullish(),
    homePhone: z.string().nullish(),
    workPhone: z.string().nullish(),
    mobilePhone: z.string().nullish(),
    whatsapp: z.string().nullish(),
    website: z.string().nullish(),
    preferredEmail: PreferredContactEnumSchema.nullish(),
    preferredPhone: PreferredContactEnumSchema.nullish()
});

/**
 * PUBLIC contactInfo shape (H-118) — only `mobilePhone`/`workPhone`/
 * `personalEmail`/`website` (`workPhone` is the optional landline, HOS-2042),
 * the fields the host contact form actually collects
 * (`ContactForm.client.tsx`'s `OWN_FIELDS`: phone/whatsapp/email/website +
 * socials) and that the owner approved for public display alongside the
 * existing WhatsApp button and social links (owner decision, H-118).
 *
 * Deliberately EXCLUDES the rest of {@link AccommodationContactInfoReadSchema}:
 * - `workEmail`/`homePhone`: not collected by the current contact
 *   form, so a value here can only come from another write path (admin edit,
 *   an import) the host never reviewed for public exposure. Stays
 *   protected/admin-only.
 * - `whatsapp`: already has its own dedicated, per-VIEWER-entitlement-gated
 *   public channel — the owner-derived `hasWhatsapp` boolean on this same
 *   schema plus `GET /protected/accommodations/:id/whatsapp` (HOS-19).
 *   Re-exposing the raw number in an unauthenticated `contactInfo.whatsapp`
 *   would silently bypass that gate for every accommodation, publishing the
 *   number to viewers whose plan is not entitled to see it.
 * - `preferredEmail`/`preferredPhone`: internal channel-preference metadata
 *   (which of the two the host prefers to be reached on), not a contact
 *   value — no public UI has a use for it.
 */
const AccommodationPublicContactInfoSchema = AccommodationContactInfoReadSchema.pick({
    mobilePhone: true,
    // HOS-2042: the owner-declared landline, published next to the mobile phone.
    workPhone: true,
    personalEmail: true,
    website: true
});

/** Social read shape — plain strings (legacy variant URLs like `m.facebook.com`/mobile share links fail the platform regex). */
const AccommodationSocialNetworksReadSchema = z.object({
    facebook: z.string().nullish(),
    instagram: z.string().nullish(),
    twitter: z.string().nullish(),
    linkedIn: z.string().nullish(),
    tiktok: z.string().nullish(),
    youtube: z.string().nullish()
});

/**
 * i18n read shape (HOS-190 / BETA-186) — each locale is individually optional and
 * nullable, unlike the strict `I18nTextSchema` which requires a complete
 * `{es,en,pt}` string triple. The single write path
 * (`apps/api/src/services/ai-translate.service.ts`) always persists a complete
 * triple, but a legacy/imported/partial value in `name_i18n`/`summary_i18n`/
 * `description_i18n` must never fail-close the owner's GET to HTTP 500 and lock
 * them out of editing (`stripWithSchema` fail-closes). Mirrors the lenient-read
 * overlays for the other free-form columns above. The TranslationPanel only reads
 * per-locale presence, so a partial shape degrades gracefully.
 */
const AccommodationI18nTextReadSchema = z
    .object({
        es: z.string().nullish(),
        en: z.string().nullish(),
        pt: z.string().nullish()
    })
    .nullish();

/**
 * Linked-catalog read shapes (HOS-321) — the amenity/feature rows the owner's
 * `GET /protected/accommodations/:id` embeds.
 *
 * The catalog is ADMIN-owned but this response is fail-closed for the HOST: a
 * single row that trips a bound in `AmenityProtectedSchema` /
 * `FeatureProtectedSchema` makes `stripWithSchema` throw INTERNAL_ERROR, the
 * GET 500s, and `editar.astro` silently redirects the owner away — they cannot
 * edit the accommodation at all and get no message explaining why. That is the
 * exact HOS-190 lock-out the lenient overlays above exist to prevent, so the
 * same treatment applies one level down.
 *
 * Relaxed: `slug`/`icon` drop their length+regex bounds (feature `slug` is
 * REQUIRED on the strict schema, so `.nullish()` here is the load-bearing half),
 * `description` accepts any partial i18n triple (the strict shape needs all
 * three locales at ≥10 chars each), `applicableVerticals` drops `.min(1)` (the
 * DB column defaults to `[]`, which the strict schema rejects outright) and its
 * enum while STAYING required, and `displayWeight` drops its `.int()` + 1..100
 * range (no DB CHECK backs it) while KEEPING `.default(50)`.
 *
 * Every relaxation here has to be ONE-DIRECTIONAL: anything this block makes
 * newly invalid — a dropped `.default()`, a widened-but-now-required key — is a
 * lock-out introduced by the very block that exists to prevent lock-outs.
 *
 * `id` stays strict because it is the only field a consumer of THIS payload
 * reads: the host editor takes the id list and resolves every label from
 * `@repo/i18n` against the separately-fetched catalog (SPEC-266). A malformed
 * `id` SHOULD fail loudly rather than silently yield a wrong selection that the
 * exact-set junction sync would then write.
 */
const LenientCatalogRowFields = {
    slug: z.string().nullish(),
    description: AccommodationI18nTextReadSchema,
    icon: z.string().nullish(),
    applicableVerticals: z.array(z.string()),
    displayWeight: z.number().default(50)
};
const AccommodationAmenityReadSchema = AmenityProtectedSchema.extend({
    ...LenientCatalogRowFields,
    /**
     * HOS-2058: relation attributes from `r_accommodation_amenity`, carried on
     * the catalog row so the host editor can rebuild its baseline.
     * NULL = not declared.
     */
    scope: AmenityScopeEnumSchema.nullish(),
    availability: AmenityAvailabilityEnumSchema.nullish(),
    /** HOS-2084: `is_optional` -- the amenity is paid separately ("Con cargo extra"). */
    isOptional: z.boolean().optional()
});
/**
 * HOS-2058 N+1: `features.category` is NOT NULL, so the strict feature schemas
 * require it. This nested read overlay keeps it `.nullish()` on purpose: per
 * the one-directional rule above, a junction projection that does not carry
 * the column must not turn the accommodation read into a 500.
 */
const LenientFeatureCategoryField = {
    category: FeatureCategoryEnumSchema.nullish()
};
const AccommodationFeatureReadSchema = FeatureProtectedSchema.extend({
    ...LenientCatalogRowFields,
    ...LenientFeatureCategoryField
});
/**
 * Admin-tier amenity row on an accommodation: the full catalog row plus the
 * HOS-2058 relation attributes from `r_accommodation_amenity`.
 * NULL = not declared.
 */
const AccommodationAmenityAdminReadSchema = AmenityAdminSchema.extend({
    scope: AmenityScopeEnumSchema.nullish(),
    availability: AmenityAvailabilityEnumSchema.nullish(),
    /** HOS-2084: `is_optional` -- the amenity is paid separately. */
    isOptional: z.boolean().optional()
});

/**
 * PUBLIC ACCESS SCHEMA
 *
 * Contains only the minimum data safe to expose to unauthenticated users.
 * Used for public listing and detail pages.
 *
 * Picks specific fields from the full schema to ensure only public data is exposed.
 */
export const AccommodationPublicSchema = AccommodationSchema.pick({
    // Identification
    id: true,
    slug: true,
    name: true,
    type: true,

    // Content
    summary: true,
    description: true,
    isVerified: true,

    // SPEC-212: I18nText translations (public-safe content fields).
    // Web public pages render these to switch the visible locale to en/pt.
    // richDescriptionI18n is intentionally NOT picked here — like the plain
    // richDescription it is premium/entitlement-gated and re-added via .extend()
    // below (the CAN_USE_RICH_DESCRIPTION strip runs server-side before serialization).
    nameI18n: true,
    summaryI18n: true,
    descriptionI18n: true,

    // Destination reference
    destinationId: true,

    // Media (public safe)
    media: true,
    videos: true,

    // Location (nested object with state, country, coordinates)
    location: true,

    // Review aggregates (public)
    averageRating: true,
    reviewsCount: true,

    // No publication state here (HOS-1641): every listing a stranger can read
    // is PUBLISHED, so exposing it would say nothing.

    // SEO (public)
    seo: true,

    // Price (public)
    price: true,

    // Tags (public)
    tags: true,

    // Social networks (public)
    socialNetworks: true,

    // Extra Info (public)
    extraInfo: true,

    // HOS-2060: structured house rules (public).
    policies: true
}).extend({
    /**
     * Public featured state. Not a column: since HOS-1419 dropped the
     * admin-curated `is_featured` it is derived in the public routes from
     * `featuredByEntitlement` (`resolvePublicIsFeatured`), which itself is never
     * exposed here. Defaults to `false` for a read that did not derive it.
     */
    isFeatured: z.boolean().default(false),
    /**
     * Slug — relaxed on the read side so accommodations whose slug was
     * generated before the BETA-172 truncation fix (onboarding drafts with a
     * long imported name) can still be fetched without tripping the write
     * schema's `max(50)` constraint. See SPEC-143 Finding #9: read schemas
     * must tolerate what the DB legitimately contains; the write path is
     * where the max(50) gate is meaningful (and where the root-cause fix —
     * truncating at generation time — lives).
     */
    slug: AccommodationReadSlugSchema,
    // HOS-190 read⊇write: assert type + presence only for free-form content
    // fields (see the lenient-shapes block at the top of this file). A legacy
    // value must never 500 the public page.
    name: z.string(),
    summary: z.string(),
    description: z.string(),
    seo: AccommodationSeoReadSchema.nullish(),
    price: AccommodationPriceReadSchema.nullish(),
    socialNetworks: AccommodationSocialNetworksReadSchema.nullish(),
    /**
     * H-118: narrow public projection of the host's contact channels
     * (phone/email/website only — see {@link AccommodationPublicContactInfoSchema}
     * for exactly what is included and why). Added via `.extend()`, not
     * `.pick()`, since the base `.pick()` call above deliberately omits
     * `contactInfo` entirely (mirrors the venue/experience public
     * schemas' "Omits: ... contactInfo (direct)" precedent) — this schema
     * re-adds a deliberately narrowed shape instead of the full one.
     */
    contactInfo: AccommodationPublicContactInfoSchema.nullish(),
    location: AccommodationLocationReadSchema.nullish(),
    /**
     * Rich-text (markdown) variant of the description for entitled hosts.
     * Must survive serialization so the web client can switch between rich
     * and plain rendering (FR-3b / FR-4 in SPEC-187). The entitlement-by-omission
     * gate (strips the field server-side for non-entitled owners) runs BEFORE
     * stripWithSchema, so schema presence is safe — omission is the protection.
     * Accepts null (DB default for un-filled rows) and undefined (the entitlement
     * gate DELETES the key, so the field is absent rather than undefined-valued),
     * matching the base schema's .nullish() declaration.
     */
    richDescription: z
        .string()
        .max(5000, { message: 'zodError.accommodation.richDescription.max' })
        .nullish(),
    /**
     * SPEC-212: I18nText translations of richDescription. Follows EXACTLY the
     * same premium gating as the plain richDescription field above — the
     * entitlement-by-omission gate (CAN_USE_RICH_DESCRIPTION) strips it
     * server-side for non-entitled owners BEFORE stripWithSchema runs, so schema
     * presence is safe; omission is the protection. Re-added via .extend() (not
     * .pick()) so it mirrors richDescription's deliberate public exposure.
     *
     * ⚠️ This field and the plain `richDescription` above MUST be gated TOGETHER,
     * in every code path. Gating only the plain one is equivalent to gating
     * NEITHER: the web transform resolves the visitor's locale from
     * `richDescriptionI18n` in PREFERENCE to `richDescription`
     * (apps/web/src/lib/api/transforms.ts), so a surviving i18n value is rendered
     * as HTML on the public detail page even when the plain field was correctly
     * omitted. This comment previously asserted a strip that did not actually
     * exist for the i18n sibling — the omission was real for `richDescription`
     * only. The server-side enforcement now lives in ONE place per surface:
     * `filterAccommodationByEntitlements` (detail routes) and
     * `stripRichDescriptionFields` (card listings), both in
     * apps/api/src/utils/entitlement-filter.ts.
     */
    richDescriptionI18n: I18nTextSchema.nullish(),
    /**
     * Media WITHOUT archivedGallery. The entity schema carries `archivedGallery`
     * for server-side use (restore on re-upgrade), but it must never be exposed
     * to public consumers. Override the picked field with the input-safe shape.
     */
    media: BaseMediaObjectSchema.nullish(),
    /** ISO 8601 creation date (for "Nuevo" badge: < 30 days). Accepts Date for raw service output. */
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
    /** Amenities with junction table data from r_accommodation_amenity. */
    amenities: z
        .array(
            z.object({
                amenityId: z.string().uuid(),
                // SPEC-266: catalog `name` was dropped; `slug` is the canonical
                // identifier and the i18n key (`accommodations.amenityNames.<slug>`).
                slug: z.string(),
                icon: z.string().nullable(),
                isOptional: z.boolean(),
                additionalCost: z.number().nullable(),
                // HOS-2058: relation attributes. NULL = not declared.
                scope: AmenityScopeEnumSchema.nullish(),
                availability: AmenityAvailabilityEnumSchema.nullish()
            })
        )
        .optional(),
    /** Features with junction table data from r_accommodation_feature. */
    features: z
        .array(
            z.object({
                featureId: z.string().uuid(),
                // SPEC-266: catalog `name` was dropped; `slug` is the canonical
                // identifier and the i18n key (`accommodations.featureNames.<slug>`).
                slug: z.string(),
                icon: z.string().nullable(),
                // HOS-2058: catalog category, used to group the public grid.
                category: FeatureCategoryEnumSchema.nullish(),
                hostReWriteName: z.string().nullable(),
                comments: z.string().nullable()
            })
        )
        .optional(),
    /** Active FAQs only (lifecycleState = 'ACTIVE', deletedAt IS NULL). */
    faqs: z
        .array(
            z.object({
                id: z.string().uuid(),
                question: z.string(),
                answer: z.string(),
                category: z.string().nullable(),
                questionI18n: I18nTextSchema.nullish(),
                answerI18n: I18nTextSchema.nullish(),
                // HOS-962: whether agent channels (AI chat, the Markdown twin) may
                // use this FAQ. Absent on rows that predate the flag (reads as `true`).
                isUsableByAi: z.boolean().optional()
            })
        )
        .optional(),
    /**
     * City projection of the linked destination (SPEC-095). Replaces the
     * geographic context that used to live inside `location` and the heavy
     * `destination` relation projection.
     */
    cityDestination: CityDestinationRefSchema.optional(),
    /**
     * Privacy-aware obfuscated coordinates (SPEC-097). The frontend renders a
     * circle of `radiusMeters` centered on `(lat, lng)` instead of a precise
     * pin. The exact coordinates are never exposed alongside this field — the
     * service projection strips `location.coordinates`, `location.street`,
     * `location.number`, `location.floor`, and `location.apartment` from the
     * public payload.
     */
    approximateLocation: ApproximateLocationSchema.optional(),
    /**
     * Whether the owning host has the AI_CHAT entitlement — i.e. the per-listing
     * AI chat assistant is available on this accommodation's detail page. This is
     * NOT a stored column: it is resolved per-owner at the API route layer (the
     * same entitlement the chat route gates on) and surfaced so the listing card
     * can show a "Chat IA" badge. Optional: absent on responses that don't enrich
     * it (only the public list endpoint populates it today).
     */
    hasAiChat: z.boolean().optional(),
    /**
     * HOS-2589 D-6: the accommodation has at least one active «Para todos» owner
     * promotion (the «Promo» search badge). Presence only, the same for every
     * reader, so it stays in the cacheable list. Resolved at the list route.
     */
    hasFreePromotion: z.boolean().optional(),
    /** HOS-2589 D-6: at least one active «Solo VIP» owner promotion (the «VIP» badge). */
    hasVipPromotion: z.boolean().optional(),
    /**
     * Whether this accommodation carries a WhatsApp contact number
     * (`contactInfo.whatsapp`). This is a cache-safe, OWNER-derived boolean —
     * the number itself is NEVER exposed on this public payload because the
     * `/public/accommodations` endpoint is shared-cached (a per-viewer field
     * would leak the first viewer's plan result to everyone). HOS-19 gates the
     * actual number by the VIEWER's plan on a separate per-user protected
     * endpoint (`GET /protected/accommodations/:id/whatsapp`); this flag only
     * tells the web whether to render the WhatsApp block / upsell at all.
     * Resolved per-accommodation at the API route layer, not stored as a column.
     */
    hasWhatsapp: z.boolean().optional(),
    /**
     * HOS-2033: the own MP4 of the listing. Present only when the asset is READY and
     * APPROVED, not deleted, and the OWNER holds the upload entitlement (owner-derived,
     * never viewer-derived: the payload is shared-cached). Detail routes only.
     */
    hostedVideo: AccommodationHostedVideoPublicSchema.optional()
});

export type AccommodationPublic = z.infer<typeof AccommodationPublicSchema>;

/**
 * One group of units on a public card (HOS-55). A closed list: no ids, no internal
 * names, no planned, stored or total counts.
 */
export const AccommodationUnitGroupSummarySchema = z.object({
    name: z.string(),
    /** Pesos per night, per unit or per bed according to `saleMode`. */
    price: z.number().nullable(),
    saleMode: z.enum(UNIT_SALE_MODES)
});

export type AccommodationUnitGroupSummary = z.infer<typeof AccommodationUnitGroupSummarySchema>;

/**
 * PUBLIC LIST ITEM SCHEMA (HOS-55)
 *
 * {@link AccommodationPublicSchema} plus what a card says about the units of a
 * complex or hotel. The fields are absent in a common listing, whose payload does
 * not change.
 *
 * They are not in the base schema because every public reader shares it and hands
 * it the raw row: `family` and `unitNoun` would appear in responses that neither
 * load the units nor leave them out for common listings.
 */
export const AccommodationPublicListItemSchema = AccommodationPublicSchema.extend({
    family: z.enum(ACCOMMODATION_FAMILIES).optional(),
    unitNoun: z.enum(UNIT_NOUNS).nullish(),
    /** Operative units: published and in service. */
    unitCount: z.number().int().optional(),
    /** Up to 3 groups with an operative unit, in the owner's order. */
    unitGroupSummaries: z.array(AccommodationUnitGroupSummarySchema).optional(),
    /** How the group that sets the "From" price is sold; `null` when no group has a price. */
    fromPriceSaleMode: z.enum(UNIT_SALE_MODES).nullish(),
    /** Places that the units passing the search add up to. */
    matchedPlaces: z.number().int().optional()
});

export type AccommodationPublicListItem = z.infer<typeof AccommodationPublicListItemSchema>;

/**
 * What the detail of a listing says about its units (HOS-55). A common listing carries the
 * same fields, empty: `SINGLE`, `null`, 0 and two empty lists.
 */
export const AccommodationPublicUnitFieldsSchema = z.object({
    family: z.enum(ACCOMMODATION_FAMILIES),
    unitNoun: z.enum(UNIT_NOUNS).nullable(),
    /** Operative units: published and in service. */
    unitCount: z.number().int(),
    /** The groups with an operative unit, in the owner's order. */
    unitGroups: z.array(PublicUnitGroupSchema),
    commonAreas: z.array(PublicCommonAreaSchema)
});

export type AccommodationPublicUnitFields = z.infer<typeof AccommodationPublicUnitFieldsSchema>;

/**
 * PUBLIC DETAIL SCHEMA (HOS-55): the page of one listing and its preview.
 *
 * The unit fields are here and not in {@link AccommodationPublicSchema} for the reason given in
 * {@link AccommodationPublicListItemSchema}. That also keeps them out of every list and of the
 * nested card, {@link AccommodationPublicCardSchema}. They are required: a detail that forgets
 * them fails instead of showing a complex as a common listing.
 */
export const AccommodationPublicDetailSchema = AccommodationPublicSchema.extend(
    AccommodationPublicUnitFieldsSchema.shape
);

export type AccommodationPublicDetail = z.infer<typeof AccommodationPublicDetailSchema>;

/**
 * PUBLIC ACCOMMODATION — CARD TIER, for NESTED embeds.
 *
 * Use this — never the full `AccommodationPublicSchema` — when another entity's public
 * schema embeds an accommodation as a relation (`post.relatedAccommodation`,
 * `ownerPromotion.accommodation`, `accommodationReview.accommodation`).
 *
 * Why it exists: the premium rich-description gate is enforced by data-level helpers
 * (`filterAccommodationByEntitlements`, `stripRichDescriptionFields`) that operate on a
 * FLAT, top-level accommodation object. They are never applied to an accommodation that
 * arrives nested inside another entity's payload. So every schema that embedded the full
 * public schema silently reopened the exact hole those helpers exist to close — the
 * owning service eager-loads the relation with no column allowlist, and
 * `stripWithSchema` keeps both fields because the schema declares them.
 *
 * Omitting them at the schema level makes the nested case fail-closed by construction:
 * there is no per-route strip to forget. Consumers of these embeds render a card
 * (id/name/slug/summary/image) and have no use for rich text.
 */
export const AccommodationPublicCardSchema = AccommodationPublicSchema.omit({
    richDescription: true,
    richDescriptionI18n: true,
    hostedVideo: true
});

export type AccommodationPublicCard = z.infer<typeof AccommodationPublicCardSchema>;

/**
 * PROTECTED ACCESS SCHEMA
 *
 * Contains data for authenticated users, including contact info and ownership.
 * Used for user dashboards, owner views, and authenticated interactions.
 *
 * Extends public schema with additional fields.
 */
export const AccommodationProtectedSchema = AccommodationSchema.pick({
    // All public fields
    id: true,
    slug: true,
    name: true,
    type: true,
    summary: true,
    description: true,
    // SPEC-212 / BETA-186: I18nText translations of the free-form content fields.
    // The owner's editor reads these to show the TranslationPanel status per locale;
    // without them here `stripWithSchema` deleted the auto-translations from the GET
    // response, so the panel always showed "—" for en/pt even when the DB had them.
    // These three are the SAME content translations the public schema exposes
    // UNGATED to anonymous visitors, so surfacing them to the authenticated OWNER
    // adds no exposure.
    nameI18n: true,
    summaryI18n: true,
    descriptionI18n: true,
    // ── BETA-199 / HOS-317: the premium pair. READ THIS BEFORE ADDING A ROUTE. ──
    //
    // `richDescription` + `richDescriptionI18n` are PREMIUM, gated per-owner by
    // `CAN_USE_RICH_DESCRIPTION`. They are declared here so the owner's editor can
    // show the TranslationPanel status for that field: the panel derives the row
    // entirely from `richDescriptionI18n`, so with the pair absent it showed "—"
    // forever and the "generate missing translations" button never disappeared.
    //
    // Declaring the pair here declares it for every consumer of this schema, and
    // this schema has TWO kinds of consumer. The contract is therefore NOT "the
    // schema decides" — parsing removes only UNDECLARED keys, so from here on it
    // protects nothing. It is:
    //
    //   1. TOP-LEVEL `responseSchema` (eight protected accommodation routes) —
    //      ONLY `protected/getById` may emit the pair, and only AFTER resolving
    //      the OWNING host's entitlements. The other seven drop it
    //      UNCONDITIONALLY via `stripRichDescriptionFields`. None of them renders
    //      rich text (they echo a mutated entity, or list cards), so the drop
    //      keeps their payloads byte-identical to what they were before the pair
    //      was declared — no entitlement lookup, and no gate to get wrong.
    //
    //   2. NESTED relation embeds (`ownerPromotion.accommodation`,
    //      `post.relatedAccommodation`, `accommodationReview.accommodation`) —
    //      these use `AccommodationProtectedCardSchema`, which omits the pair
    //      outright. No data-level strip ever reaches an accommodation nested
    //      inside another entity's payload, and the owning services eager-load
    //      the relation with no column allowlist, so an embed of THIS schema is
    //      an ungated leak by construction. Read that schema's comment before
    //      embedding an accommodation anywhere.
    //
    // A consumer added later would leak silently, on either axis. Tests, not this
    // comment, are what catch that — and it is worth knowing exactly what they do
    // and do not cover, because an overstated guard gets read as coverage:
    //
    //   - the `rich-description-strip` rule of `scripts/check-api-static-guards.ts` walks every
    //     file under `apps/api/src/routes` and flags any whose `responseSchema` is
    //     this schema WRITTEN AS THE BARE IDENTIFIER. A composed value
    //     (`z.array(...)`, `z.object({ accommodation: ... })`, a local alias) is
    //     NOT discovered.
    //   - `accommodation-protected-card.test.ts` parses each embedding parent with
    //     a premium-carrying fixture, so it holds whichever schema the parent
    //     names — including a swap to the admin tier, which carries the pair too.
    //     It iterates the relation fields that exist TODAY, by name.
    //   - the `accommodation-nested-embed` rule of `pnpm check:package-scanners` covers the two shapes that test cannot
    //     iterate: a FOURTH embedder file, and a SECOND relation added to an
    //     existing one. It reasons about identifiers over
    //     `packages/schemas/src/entities` only, so a relation built from a
    //     locally-composed schema is not seen.
    richDescription: true,
    richDescriptionI18n: true,
    // HOS-929: the owner's own editor needs the featuring source to know
    // whether the listing is CURRENTLY featured — the addon upsell in the
    // editor hub reads this to decide whether to show at all. It is the only
    // source since HOS-1419 dropped `is_featured`. A billing-status boolean,
    // not premium content.
    featuredByEntitlement: true,
    destinationId: true,
    media: true,
    videos: true,
    location: true,
    averageRating: true,
    reviewsCount: true,
    seo: true,
    price: true,
    tags: true,
    extraInfo: true,
    // HOS-2060: structured house rules, round-tripped to the owner editor.
    policies: true,

    // Protected fields - ownership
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
     * Public featured state. Not a column: since HOS-1419 dropped the
     * admin-curated `is_featured` it is derived in the public routes from
     * `featuredByEntitlement` (`resolvePublicIsFeatured`), which itself is never
     * exposed here. Defaults to `false` for a read that did not derive it.
     */
    isFeatured: z.boolean().default(false),
    /**
     * Slug — relaxed on the read side so accommodations whose slug was
     * generated before the BETA-172 truncation fix (onboarding drafts with a
     * long imported name) can still be fetched without tripping the write
     * schema's `max(50)` constraint. See SPEC-143 Finding #9: read schemas
     * must tolerate what the DB legitimately contains; the write path is
     * where the max(50) gate is meaningful (and where the root-cause fix —
     * truncating at generation time — lives).
     */
    slug: AccommodationReadSlugSchema,
    // HOS-190 read⊇write: the OWNER edits this accommodation off this exact
    // schema — a single stored value stricter than today's write bounds (a
    // legacy short `description`, an AR local-format phone, a `seo` block the
    // host cannot even edit, a `0` price) used to 500 the GET and lock the
    // owner out of editing EVERYTHING. Assert type + presence only for these
    // free-form fields; content bounds stay on the write/domain schema. See the
    // lenient-shapes block at the top of this file and SPEC-143 Finding #9.
    name: z.string(),
    summary: z.string(),
    description: z.string(),
    // BETA-186 / HOS-190: lenient i18n read overlay so a legacy/partial value in
    // these columns never fail-closes the owner's editor GET (and the list/patch/
    // publish/unpublish/create routes that reuse this schema). See the lenient
    // AccommodationI18nTextReadSchema definition above.
    nameI18n: AccommodationI18nTextReadSchema,
    summaryI18n: AccommodationI18nTextReadSchema,
    descriptionI18n: AccommodationI18nTextReadSchema,
    // BETA-199: same read⊇write relaxation as the free-form fields above. The
    // write schema bounds `richDescription` at 5000 chars, but the column is
    // also written by the URL-import AI path, so a stored value over that bound
    // must not fail-close the owner's editor GET (the HOS-190 lock-out).
    richDescription: z.string().nullish(),
    richDescriptionI18n: AccommodationI18nTextReadSchema,
    seo: AccommodationSeoReadSchema.nullish(),
    price: AccommodationPriceReadSchema.nullish(),
    contactInfo: AccommodationContactInfoReadSchema.nullish(),
    socialNetworks: AccommodationSocialNetworksReadSchema.nullish(),
    location: AccommodationLocationReadSchema.nullish(),
    /**
     * Media WITHOUT archivedGallery. The entity schema carries `archivedGallery`
     * for server-side use, but it must never be exposed to authenticated (non-admin)
     * consumers either. Override the picked field with the input-safe shape.
     */
    media: BaseMediaObjectSchema.nullish(),
    /** Owner data from users table JOIN (protected tier). */
    owner: UserProtectedSchema.optional(),
    /** City projection of the linked destination (SPEC-095). */
    cityDestination: CityDestinationRefSchema.optional(),
    /**
     * Amenities linked through r_accommodation_amenity (protected tier).
     * Uses the lenient read overlay — see `AccommodationAmenityReadSchema`
     * (HOS-321): an admin-owned catalog row must never 500 the owner's GET.
     */
    amenities: z.array(AccommodationAmenityReadSchema).optional(),
    /** Features linked through r_accommodation_feature (protected tier). Same overlay rationale. */
    features: z.array(AccommodationFeatureReadSchema).optional(),
    /** SPEC-097 — Approximate location preview ("how a public visitor sees this"). */
    approximateLocation: ApproximateLocationSchema.optional(),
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
    locationException: LocationExceptionOwnerViewSchema.optional(),
    /** HOS-55: whether it is a common listing, a complex or a hotel. */
    family: z.enum(ACCOMMODATION_FAMILIES).optional(),
    /** HOS-55: the word the owner uses for the units; `null` in a common listing. */
    unitNoun: z.enum(UNIT_NOUNS).nullish(),
    /**
     * HOS-55: the groups in order with their units, drafts and stored ones included. Only the own
     * detail (`protected/getById`) reads them; empty in a common listing.
     */
    unitGroups: z.array(OwnerUnitGroupWithUnitsSchema).optional(),
    /** HOS-55: the common areas in order, each with its photos. Only the own detail reads them. */
    commonAreas: OwnerCommonAreasSchema.shape.commonAreas.optional(),
    /**
     * HOS-55: whether a complex or hotel has a unit that could be published, by the rule of the
     * publish gate. Only the own detail answers it; absent in a common listing.
     */
    hasReadyUnit: z.boolean().optional()
});

export type AccommodationProtected = z.infer<typeof AccommodationProtectedSchema>;

/**
 * PROTECTED ACCOMMODATION — CARD TIER, for NESTED embeds.
 *
 * Use this — never the full `AccommodationProtectedSchema` — when another entity's
 * protected schema embeds an accommodation as a relation (`ownerPromotion.accommodation`,
 * `post.relatedAccommodation`, `accommodationReview.accommodation`).
 *
 * The protected-tier twin of {@link AccommodationPublicCardSchema}, and it exists for
 * the same reason: the rich-description gate is enforced by data-level helpers
 * (`stripRichDescriptionFields`, and the owner-entitlement resolution in
 * `protected/getById`) that operate on a FLAT, top-level accommodation object. They
 * are never applied to an accommodation that arrives NESTED inside another entity's
 * payload. So every schema embedding the full protected schema would silently reopen
 * the hole those helpers exist to close — the owning service eager-loads the relation
 * with no column allowlist (`getDefaultListRelations()` → Drizzle `with:` → every
 * column), and `stripWithSchema` keeps whatever the schema declares.
 *
 * That was not a hazard while the pair was undeclared: an undeclared key is dropped
 * by parsing, so the nested case was accidentally safe. Declaring the pair for the
 * owner's editor (BETA-199) removed that accident, which is exactly why this variant
 * had to arrive in the same change. Omitting the fields here makes the nested case
 * fail-closed by construction: there is no per-route strip to forget, and no
 * entitlement to resolve for a relation nobody renders rich text from.
 *
 * `featuredByEntitlement` (HOS-929) rides the same hazard: `PostService.getDefaultListRelations()`
 * eager-loads `relatedAccommodation` with no column allowlist on every `GET /protected/posts`
 * and `/protected/posts/:id`, which authorize only `authorId === actor.id` — never ownership of
 * the referenced accommodation. A content author who lists/edits their own post about ANOTHER
 * user's accommodation would otherwise receive that owner's billing-derived flag. Omitted here
 * for the same fail-closed reason as the rich-description pair, not because it is equally
 * sensitive (it is a boolean, not PII/credentials).
 */
export const AccommodationProtectedCardSchema = AccommodationProtectedSchema.omit({
    richDescription: true,
    richDescriptionI18n: true,
    featuredByEntitlement: true,
    // HOS-55: the units of a listing are for its owner, and an embed has no use for them.
    family: true,
    unitNoun: true,
    unitGroups: true,
    commonAreas: true
});

export type AccommodationProtectedCard = z.infer<typeof AccommodationProtectedCardSchema>;

/**
 * ADMIN ACCESS SCHEMA
 *
 * Contains ALL fields including sensitive admin-only data.
 * Used for admin dashboard, moderation, and management.
 *
 * This is essentially the full schema.
 */
export const AccommodationAdminSchema = AccommodationSchema.extend({
    /**
     * Slug — relaxed on the read side so accommodations whose slug was
     * generated before the BETA-172 truncation fix (onboarding drafts with a
     * long imported name) can still be fetched by the admin panel without
     * tripping the write schema's `max(50)` constraint. See SPEC-143
     * Finding #9: read schemas must tolerate what the DB legitimately
     * contains; the write path is where the max(50) gate is meaningful.
     */
    slug: AccommodationReadSlugSchema,
    // HOS-190 read⊇write: assert type + presence only for free-form content
    // fields so a legacy/imported value never 500s the admin GET. Content
    // bounds stay on the write/domain schema. See the lenient-shapes block at
    // the top of this file and SPEC-143 Finding #9.
    name: z.string(),
    summary: z.string(),
    description: z.string(),
    seo: AccommodationSeoReadSchema.nullish(),
    price: AccommodationPriceReadSchema.nullish(),
    contactInfo: AccommodationContactInfoReadSchema.nullish(),
    socialNetworks: AccommodationSocialNetworksReadSchema.nullish(),
    location: AccommodationLocationReadSchema.nullish(),
    /** Owner data from users table JOIN (admin tier). */
    owner: UserAdminSchema.optional(),
    /** City projection of the linked destination (SPEC-095). */
    cityDestination: CityDestinationRefSchema.optional(),
    /** Amenities with junction table data from r_accommodation_amenity (admin tier). */
    amenities: z.array(AccommodationAmenityAdminReadSchema).optional(),
    /**
     * Features with junction table data from r_accommodation_feature (admin
     * tier). `category` stays lenient here, like the protected overlay.
     */
    features: z.array(FeatureAdminSchema.extend(LenientFeatureCategoryField)).optional(),
    /** SPEC-097 — Approximate location preview ("how a public visitor sees this"). */
    approximateLocation: ApproximateLocationSchema.optional(),
    /** HOS-55: whether it is a complex or a hotel. Absent in the list and detail of a common one. */
    family: z.enum(ACCOMMODATION_FAMILIES).optional(),
    /** HOS-55: the word the owner uses for the units; absent or `null` in a common listing. */
    unitNoun: z.enum(UNIT_NOUNS).nullish(),
    /** HOS-55: operative units, published and in service. Only the list and the detail answer it. */
    unitCount: z.number().int().optional(),
    /**
     * HOS-55: whether a complex or hotel has a unit that could be published, by the rule of the
     * publish gate. Only the detail answers it.
     */
    hasReadyUnit: z.boolean().optional()
});

export type AccommodationAdmin = z.infer<typeof AccommodationAdminSchema>;
