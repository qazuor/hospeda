import { z } from 'zod';
import { VENUE_BUSINESS_LINE_VALUES } from '../../catalog/business-lines.js';
import { DestinationIdSchema, UserIdSchema } from '../../common/id.schema.js';
import { ListingVideosInputSchema } from '../../common/listing-video-input.schema.js';
import { SeoSchema } from '../../common/seo.schema.js';
import { stripShapeDefaults } from '../../utils/utils.js';
import { AmenityRelationAttributesListSchema } from '../amenity/amenity.schema.js';
import { VenueSchema } from './venue.schema.js';

/**
 * venue CRUD Schemas
 *
 * This file contains all schemas related to CRUD operations for venue listings:
 * - Admin create (full identity control)
 * - Owner update (operational fields only — no identity manipulation)
 * - Patch / partial update (alias of owner update for clarity)
 * - Delete (soft by default, optional hard delete)
 * - Restore
 */

// ============================================================================
// ADMIN CREATE SCHEMAS
// ============================================================================

/**
 * Schema for creating a new venue listing (admin path).
 *
 * Admins control identity fields (name, slug, type, destinationId) and can
 * optionally assign an owner on creation.
 *
 * ### Junction sync fields (write-only)
 *
 * - `amenityIds` — Optional list of amenity UUIDs to associate with the new
 *   listing. When provided, the service inserts rows in the junction table
 *   transactionally. Omitting is a no-op.
 * - `featureIds` — Same contract for the feature junction table.
 *
 * These are **write-only inputs** and do not appear in read responses.
 */
export const VenueAdminCreateInputSchema = VenueSchema.omit({
    // Written only by writeTranslationPairs (HOS-2658).
    translationMeta: true,
    id: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    updatedById: true,
    deletedAt: true,
    deletedById: true,
    // HOS-1286: server-managed billing flag. Written ONLY by the
    // featured-by-entitlement sync primitives — never from a request body, not
    // even an admin's. Same treatment as `accommodations.featuredByEntitlement`.
    featuredByEntitlement: true,
    // Server-managed (HOS-3048): only the verify admin action flips these.
    isVerified: true,
    verifiedAt: true,
    verifiedById: true,
    // HOS-1641: server-managed. Only the PB publication transitions write the
    // publication state — never a request body, not even an admin's.
    publicationStatus: true,
    // HOS-895: the uploaded menu photo/PDF. Written ONLY by
    // `POST`/`DELETE /venue/{id}/menu-file`, in the same
    // request that stores or destroys the Cloudinary asset — never
    // from a listing body. Omitted here because these schemas are
    // built with `.omit(...)`, so a field is accepted unless it is
    // named: leaving them in let a request body set `menuFileUrl`
    // to `javascript:…` (a stored-XSS sink, since `z.string().url()`
    // does not restrict the scheme) and set `menuFilePublicId` to
    // ANOTHER listing's Cloudinary id, which `DELETE /menu-file`
    // would then destroy. Same rule, same reason as `media` below.
    menuFileUrl: true,
    menuFilePublicId: true,
    menuFileKind: true,
    // HOS-1846: server-managed price freshness. Written only by
    // `venue.night-info.ts` when the price changes — never from a body.
    entryPriceUpdatedAt: true
}).extend({
    /** Optional create-time business line selection; the service preselects by type when omitted. */
    businessLines: z
        .array(z.enum(['food', 'nightlife'], { error: 'zodError.venue.businessLines.invalid' }), {
            error: 'zodError.venue.businessLines.invalidType'
        })
        .optional(),
    /** Optional slug override; auto-generated from name when absent. */
    slug: z
        .string()
        .min(2, { message: 'zodError.listing.slug.min' })
        .max(100, { message: 'zodError.listing.slug.max' })
        .optional(),
    /**
     * Owning user UUID. REQUIRED (H-88): `venues.owner_id` is NOT NULL
     * with no default, so a create without it cannot produce a row — the insert
     * fails with a 23502 and the caller gets an opaque 500 "A database error
     * occurred" that names nothing. Declaring it required rejects the payload at
     * the boundary with a 400 that names the field instead.
     *
     * Deliberately NOT defaulted to the acting admin: the documented flow is
     * "admins create the listing and provision the owner", so the owner is a
     * real merchant account rather than whoever filled in the form. The owner
     * self-create route (`routes/venue/protected/create.ts`) already supplies
     * `ownerId: actor.id` explicitly and is unaffected.
     */
    ownerId: UserIdSchema,
    /**
     * Destination UUID for the listing. REQUIRED for the same reason as
     * {@link ownerId} — `venues.destination_id` is NOT NULL with no
     * default (H-88).
     */
    destinationId: DestinationIdSchema,
    /**
     * Optional list of amenity UUIDs to associate on create (write-only).
     * Syncs the junction table transactionally alongside the venue row.
     * Undefined → no junction rows written.
     */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.venue.amenityIds.invalidUuid' }))
        .optional(),
    /**
     * Optional list of feature UUIDs to associate on create (write-only).
     * Syncs the junction table transactionally alongside the venue row.
     * Undefined → no junction rows written.
     */
    featureIds: z
        .array(z.string().uuid({ message: 'zodError.venue.featureIds.invalidUuid' }))
        .optional()
});

/** TypeScript type for {@link VenueAdminCreateInputSchema}. */
export type VenueAdminCreateInput = z.infer<typeof VenueAdminCreateInputSchema>;

/** Owner draft persistence allows an empty description; admin create stays strict. */
export const VenueDraftCreateInputSchema = VenueAdminCreateInputSchema.omit({
    // HOS-3168: `media` is not part of an owner draft. The owner-create body
    // already omits it; omitting it here too keeps the re-parse from carrying
    // a `media` key (and its caller-chosen `moderationState`) into the insert.
    media: true
}).extend({
    description: z.string().max(2000, { message: 'zodError.listing.description.max' })
});

/** TypeScript type for owner draft persistence. */
export type VenueDraftCreateInput = z.infer<typeof VenueDraftCreateInputSchema>;

/**
 * Schema for the admin create response.
 * Returns the complete venue object.
 */
export const VenueAdminCreateOutputSchema = VenueSchema;

/** TypeScript type for {@link VenueAdminCreateOutputSchema}. */
export type VenueAdminCreateOutput = z.infer<typeof VenueAdminCreateOutputSchema>;

// ============================================================================
// OWNER UPDATE SCHEMAS (operational only)
// ============================================================================

/**
 * Schema for owner-managed updates to a venue listing.
 *
 * **HOS-166 D-1 — SPEC-239 decision #5 is deliberately REVERSED here.** That
 * decision was coherent only under SPEC-239's decision #1 (admin creates every
 * listing) — once the admin's only action is approving a lead, somebody has to
 * type the identity in, and the only remaining candidate is the owner. So the
 * owner now loads their own identity: `name`, `description`, `destinationId`
 * are owner-editable, on top of the operational sections. Do NOT "restore" the
 * old admin-only identity-strip — that would silently re-weld the admin into
 * every listing's core content, which is the exact regression this reversal
 * exists to prevent.
 *
 * **`slug` stays out of this schema on purpose (HOS-166 OQ-3).** It is
 * owner-*visible* but not owner-*editable* directly: the server derives it from
 * `name`, now auto-syncs it while the listing is still unpublished (HOS-784
 * stage 1), and keeps it out of the PATCH body so the owner cannot forge an
 * arbitrary URL. Once the listing is published, a free rename vector would
 * enable slug-squatting and break indexed links. Any `slug` key in an owner
 * PATCH body is silently stripped (Zod's default unknown-key behaviour).
 *
 * **Control fields stay out (HOS-166 §6.2 / AC-19, HOS-1641):** `publicationStatus`
 * and `ownerId` are **intentionally
 * absent** from this schema — these are the *control* fields (as opposed to
 * *identity*), and the reversal above is scoped to identity only. Any of these
 * keys in an owner PATCH body is silently stripped.
 *
 * Per SPEC-253 §3, the following fields are also owner-editable:
 * - `type`             — listing sub-category (SPEC-253 D1: YES; removed from
 *                        identity-strip guard, AC-5)
 * - `summary`          — short marketing summary
 *
 * **Translations are NOT part of this PATCH (HOS-2658 DL-4, AC-22):**
 * `nameI18n`, `summaryI18n`, `descriptionI18n` and `richDescriptionI18n` are
 * written per pair through `PUT /venues/{id}/translations` only. Any of these
 * keys in an owner PATCH body is silently stripped. `entryNoteI18n` stays:
 * it carries the Spanish source of the entry note (no plain column), and the
 * service keeps the stored `en`/`pt` (AC-25).
 *
 * Previously-permitted operational sections (unchanged):
 * - `openingHours`   — schedule (gated by `the vertical's EDIT_OWN`)
 * - `contactInfo`    — contact details (gated by `the vertical's EDIT_OWN`)
 * - `whatsappVisibility` — who may see the WhatsApp button (HOS-2256)
 * - `socialNetworks` — social links (gated by `the vertical's EDIT_OWN`)
 * - `media`          — featured image, gallery, videos (gated by `the vertical's EDIT_OWN`)
 * - `menuUrl`        — online menu URL (gated by `the vertical's EDIT_OWN`)
 * - `priceRange`     — price-range tier (gated by `the vertical's EDIT_OWN`)
 * - `richDescription`— rich-text description (gated by `the vertical's EDIT_OWN`)
 * - `amenityIds`     — junction sync (gated by `the vertical's EDIT_OWN`)
 * - `featureIds`     — junction sync (gated by `the vertical's EDIT_OWN`)
 *
 * NOT permitted for owner (admin-only — control fields + immutable identity):
 * - `slug` (not owner-editable directly — HOS-166 OQ-3)
 * - `publicationStatus` (written only by the PB publication transitions —
 *   HOS-1641), `ownerId` (control fields — HOS-166 §6.2)
 * - `priceFrom`, `priceUnit` (venue uses `priceRange` + `menuUrl` instead)
 */
export const VenueOwnerUpdateInputSchema = VenueSchema.pick({
    // HOS-166 D-1: identity fields the owner now controls.
    name: true,
    description: true,
    destinationId: true,
    // HOS-2189: structured postal address (the `location` section).
    location: true,
    // Previously owner-editable (SPEC-253 §3 / operational sections).
    type: true,
    summary: true,
    openingHours: true,
    contactInfo: true,
    // HOS-2256 section 7.8: who may see the WhatsApp button.
    whatsappVisibility: true,
    socialNetworks: true,
    // HOS-372: `media` is not writable — the `media` JSONB column was dropped.
    // Photos are written through the relational `venue_media` endpoints and
    // videos through the top-level `videos` column, declared in `.extend` below
    // (HOS-2258: capped, moderation state server-stamped).
    menuUrl: true,
    priceRange: true,
    richDescription: true,
    // HOS-1846 nightInfo (DEC-FAC-040): the owner PATCH owns the section's six
    // writable fields. `entryPriceUpdatedAt` is intentionally absent: it is
    // server-managed (see the `.omit` schemas). A field missing from this
    // `.pick` is silently dropped by Zod, so the section would never persist.
    entryKind: true,
    entryNoteI18n: true,
    entryPriceFrom: true,
    // HOS-2060: structured house rules. Owner-declared, no entitlement,
    // validated whole by `VenuePoliciesSchema`.
    policies: true
})
    .partial()
    .extend({
        seo: SeoSchema.optional(),
        /** Optional business-line replacement; section checks use this resulting state. */
        businessLines: z
            .array(
                z.enum(['food', 'nightlife'], { error: 'zodError.venue.businessLines.invalid' }),
                {
                    error: 'zodError.venue.businessLines.invalidType'
                }
            )
            .optional(),
        /**
         * Optional amenity UUID list for junction sync on update (write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        amenityIds: z
            .array(z.string().uuid({ message: 'zodError.venue.amenityIds.invalidUuid' }))
            .optional(),
        /**
         * Optional feature UUID list for junction sync on update (write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        featureIds: z
            .array(z.string().uuid({ message: 'zodError.venue.featureIds.invalidUuid' }))
            .optional(),
        /**
         * HOS-2061: per-amenity relation attributes (`scope`, `availability`),
         * write-only. The same contract as the accommodation update — see
         * `AmenityRelationAttributesListSchema`.
         */
        amenityAttributes: AmenityRelationAttributesListSchema.optional(),
        /** Published rename opt-in (HOS-784 stage 2). */
        refreshSlugFromName: z.boolean().optional(),
        /**
         * HOS-2258: linked videos (YouTube, Vimeo, Dailymotion). At most 6, and
         * the client cannot choose the moderation state: it is stamped `APPROVED`
         * on the way out. Writing this field needs the `can_embed_video`
         * entitlement (the `media.videos` section trait).
         */
        videos: ListingVideosInputSchema.nullish()
    });

/** TypeScript type for {@link VenueOwnerUpdateInputSchema}. */
export type VenueOwnerUpdateInput = z.infer<typeof VenueOwnerUpdateInputSchema>;

// ============================================================================
// OWNER CREATE SCHEMA (HOS-166 §7.2)
// ============================================================================

/**
 * Schema for a `VENUE_OWNER` self-service listing create
 * (`POST /api/v1/protected/venue/`, HOS-166 §7.2).
 *
 * Unlike {@link VenueAdminCreateInputSchema} (which trusts the caller for
 * `ownerId`/`slug` because only staff can reach it), this
 * schema **omits every server-forced or control field** so the route handler
 * is the only place those values can come from:
 *
 * - `ownerId` — never accepted from the body; the route always sets it to
 *   `actor.id` (D-3 — an owner can only ever create a listing for themselves).
 * - `slug` — never accepted from the body; derived server-side from `name` at
 *   create time by `BaseListingService._beforeCreate` (HOS-166 OQ-3).
 * - `publicationStatus` — control field; a listing is born `DRAFT` and only
 *   the PB publication transitions move it (HOS-166 D-3 — complete first, pay
 *   after; HOS-1641).
 * - `reviewsCount`, `averageRating`, `rating` — server-computed aggregates;
 *   nonsensical on a brand-new listing with no reviews yet.
 *
 * Description may be omitted for a draft, but must meet normal limits when supplied.
 * `destinationId` stays optional here; the web form and draft persistence require it.
 * Publish-readiness is a separate `resolveListingCompleteness` gate.
 */
export const VenueOwnerCreateInputSchema = VenueSchema.omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    updatedById: true,
    deletedAt: true,
    deletedById: true,
    // HOS-895: the uploaded menu photo/PDF. Written ONLY by
    // `POST`/`DELETE /venue/{id}/menu-file`, in the same
    // request that stores or destroys the Cloudinary asset — never
    // from a listing body. Omitted here because these schemas are
    // built with `.omit(...)`, so a field is accepted unless it is
    // named: leaving them in let a request body set `menuFileUrl`
    // to `javascript:…` (a stored-XSS sink, since `z.string().url()`
    // does not restrict the scheme) and set `menuFilePublicId` to
    // ANOTHER listing's Cloudinary id, which `DELETE /menu-file`
    // would then destroy. Same rule, same reason as `media` below.
    menuFileUrl: true,
    menuFilePublicId: true,
    menuFileKind: true,
    // HOS-1846: server-managed price freshness, never accepted from a body.
    entryPriceUpdatedAt: true,
    // HOS-1113: three more that the owner PATCH already refuses and this
    // create silently accepted, because a `.omit()` schema takes every base
    // field it does not name. The owner-create body is spread verbatim into
    // `venueAdminCreateInputSchema.parse(...)` by the route handler and
    // inserted, so "accepted here" means "written to the row".
    //
    // - `adminInfo` — the `admin_info` jsonb column: internal staff notes plus
    //   a `favorite` flag. It has its own permission-gated write path
    //   (`BaseCrudAdminService.setAdminInfo`) and is stripped from every public
    //   projection, so a merchant filling it in on create is writing into the
    //   staff surface from an unauthenticated-role body.
    // - `translationMeta` — SPEC-212 curation metadata, written by the AI
    //   translation pipeline and documented "exposed on admin responses only".
    //   No `translation_meta` column exists on `venues` today, so this is
    //   inert rather than live — it is omitted so it cannot become live the day
    //   the column lands.
    // - `media` — the `media` jsonb column was DROPPED (HOS-372); photos live in
    //   `venue_media`. `venueUpdateInputSchema` omits it for exactly
    //   this reason (see HOS-382 below); accepting it here reproduces the same
    //   silently-vanishing-photo path on the owner's first save.
    adminInfo: true,
    translationMeta: true,
    media: true,
    // Server-forced — never accepted from the owner's request body.
    ownerId: true,
    slug: true,
    publicationStatus: true,
    // HOS-1286: server-managed. Written ONLY by the featured-by-entitlement sync
    // primitives, never through create/update — the same treatment
    // `accommodation.crud.schema.ts` gives its twin.
    featuredByEntitlement: true,
    // Server-managed (HOS-3048): only the verify admin action flips these.
    isVerified: true,
    verifiedAt: true,
    verifiedById: true,
    // Server-computed aggregates — nonsensical on create.
    reviewsCount: true,
    averageRating: true,
    rating: true
}).extend({
    /** Filled later in the editor; supplied descriptions retain their normal minimum. */
    description: VenueSchema.shape.description.optional(),
    /**
     * HOS-2258: linked videos go through the same rules as the owner PATCH
     * (max 6, `APPROVED` stamped by the server). The route declares the
     * `videos` section trait, so a create body that carries videos needs
     * `can_embed_video` too. Without this override the `.omit()` schema took
     * the base `videos` field verbatim, with any `moderationState` and no cap.
     */
    videos: ListingVideosInputSchema.nullish(),
    businessLines: z
        .array(z.enum(['food', 'nightlife'], { error: 'zodError.venue.businessLines.invalid' }), {
            error: 'zodError.venue.businessLines.invalidType'
        })
        .optional(),
    /** Optional at create — publish-readiness is checked separately (§6.6). */
    destinationId: DestinationIdSchema.optional(),
    /**
     * Optional list of amenity UUIDs to associate on create (write-only).
     * Syncs the junction table transactionally alongside the venue row.
     */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.venue.amenityIds.invalidUuid' }))
        .optional(),
    /**
     * Optional list of feature UUIDs to associate on create (write-only).
     * Syncs the junction table transactionally alongside the venue row.
     */
    featureIds: z
        .array(z.string().uuid({ message: 'zodError.venue.featureIds.invalidUuid' }))
        .optional()
});

/** TypeScript type for {@link VenueOwnerCreateInputSchema}. */
export type VenueOwnerCreateInput = z.infer<typeof VenueOwnerCreateInputSchema>;

// ============================================================================
// GENERAL UPDATE SCHEMAS (admin path)
// ============================================================================

/**
 * Schema for admin full / partial updates to a venue listing (PATCH).
 *
 * All entity fields are partial so the admin may update any subset.
 * Uses `stripShapeDefaults` (same as accommodation) to prevent Zod 4's
 * `.partial()` from injecting defaults for absent keys.
 *
 * ### Why server-managed fields are explicitly omitted
 *
 * Even though `stripShapeDefaults` removes `.default()` wrappers, fields like
 * `ownerId`, `reviewsCount`, and `averageRating` must never arrive at the service
 * from a generic PATCH body:
 *
 * - `ownerId` — immutable after creation; ownership change requires a dedicated
 *   admin action, not a generic update payload.
 * - `reviewsCount` / `averageRating` — server-computed aggregates updated by
 *   the review subsystem, not by the admin CRUD path.
 *
 * Explicitly omitting them here enforces that constraint at the schema boundary,
 * matching the spirit of accommodation's omit of its server-managed flags.
 * `publicationStatus` is omitted for the same reason: only the PB publication
 * transitions write it (HOS-1641).
 */
export const VenueUpdateInputSchema = z
    .object(
        // Zod 4's `.partial()` does NOT strip `.default()` (unlike Zod 3): without
        // this, a PATCH like `{ name: 'x' }` would arrive at the service carrying
        // injected defaults (`featuredByEntitlement:false`, review stats, etc.),
        // silently overwriting server state. Stripping the top-level defaults
        // restores correct "absent key = no change" PATCH semantics. See `stripShapeDefaults`.
        stripShapeDefaults(
            VenueSchema.omit({
                // Written only by writeTranslationPairs (HOS-2658).
                translationMeta: true,
                id: true,
                createdAt: true,
                updatedAt: true,
                createdById: true,
                updatedById: true,
                deletedAt: true,
                deletedById: true,
                // HOS-1846: server-managed price freshness (see the venue schema).
                entryPriceUpdatedAt: true,
                // Server-managed (HOS-1286): written ONLY by the
                // featured-by-entitlement sync primitives, the addon checkout
                // confirmation and the reconcile cron — never through the generic
                // PATCH path. Omitted here because these schemas are built with
                // `.omit(...)`, so a field is accepted unless it is named: leaving
                // it in would let an owner send `featuredByEntitlement: true` in
                // their own update and feature their listing without buying the
                // add-on, which is the exact product HOS-1286 exists to sell.
                featuredByEntitlement: true,
                // Server-managed (HOS-3048): only the verify admin action flips these.
                isVerified: true,
                verifiedAt: true,
                verifiedById: true,
                // Server-managed (HOS-1641): only the PB publication transitions
                // write the publication state.
                publicationStatus: true,
                // Server-managed: ownership change requires a dedicated admin action,
                // not a generic PATCH body.
                ownerId: true,
                // Server-computed aggregates — updated by the review subsystem only.
                reviewsCount: true,
                averageRating: true,
                // HOS-895: the uploaded menu photo/PDF. Written ONLY by
                // `POST`/`DELETE /venue/{id}/menu-file`, in the same
                // request that stores or destroys the Cloudinary asset — never
                // from a listing body. Omitted here because these schemas are
                // built with `.omit(...)`, so a field is accepted unless it is
                // named: leaving them in let a request body set `menuFileUrl`
                // to `javascript:…` (a stored-XSS sink, since `z.string().url()`
                // does not restrict the scheme) and set `menuFilePublicId` to
                // ANOTHER listing's Cloudinary id, which `DELETE /menu-file`
                // would then destroy. Same rule, same reason as `media` below.
                menuFileUrl: true,
                menuFilePublicId: true,
                menuFileKind: true,
                // HOS-372: the `media` JSONB column was dropped. Photos live in
                // `venue_media` and are written through the relational media
                // endpoints; videos travel as the top-level `videos` column, which
                // stays writable here. `media` remains a RESPONSE field, composed
                // from the rows on the way out — it is only the write side that goes.
                media: true
            }).shape
        )
    )
    .partial()
    .extend({
        businessLines: z
            .array(
                z.enum(['food', 'nightlife'], { error: 'zodError.venue.businessLines.invalid' }),
                {
                    error: 'zodError.venue.businessLines.invalidType'
                }
            )
            .optional(),
        /**
         * Optional amenity UUID list for junction sync on update (write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        amenityIds: z
            .array(z.string().uuid({ message: 'zodError.venue.amenityIds.invalidUuid' }))
            .optional(),
        /**
         * Optional feature UUID list for junction sync on update (write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        featureIds: z
            .array(z.string().uuid({ message: 'zodError.venue.featureIds.invalidUuid' }))
            .optional(),
        /**
         * HOS-2061: per-amenity relation attributes (`scope`, `availability`),
         * write-only. The same contract as the accommodation update — see
         * `AmenityRelationAttributesListSchema`.
         */
        amenityAttributes: AmenityRelationAttributesListSchema.optional(),
        /** Published rename opt-in (HOS-784 stage 2). */
        refreshSlugFromName: z.boolean().optional()
    });

/** TypeScript type for {@link VenueUpdateInputSchema}. */
export type VenueUpdateInput = z.infer<typeof VenueUpdateInputSchema>;

/**
 * Alias of {@link VenueUpdateInputSchema} for explicit PATCH semantics.
 */
export const VenuePatchInputSchema = VenueUpdateInputSchema;

/** TypeScript type for {@link VenuePatchInputSchema}. */
export type VenuePatchInput = z.infer<typeof VenuePatchInputSchema>;

/**
 * Body of the dedicated business-line change route (ACC:27, HOS-1875).
 *
 * The classification of a venue and nothing else: the object is `.strict()`, so
 * a body that also tries to write content is a 400 before the service sees it.
 * The service's own action-27 scope is the second layer
 * (`assertBusinessLinesChangeOnly`). No `vertical` field (F-V1-047): the route's
 * listing access declares it.
 */
export const VenueBusinessLinesChangeInputSchema = z
    .object({
        businessLines: z.array(
            z.enum(VENUE_BUSINESS_LINE_VALUES, {
                error: 'zodError.venue.businessLines.invalid'
            }),
            { error: 'zodError.venue.businessLines.invalidType' }
        )
    })
    .strict();

/** TypeScript type for {@link VenueBusinessLinesChangeInputSchema}. */
export type VenueBusinessLinesChangeInput = z.infer<typeof VenueBusinessLinesChangeInputSchema>;

/**
 * Schema for venue update response.
 * Returns the complete updated venue object.
 */
export const VenueUpdateOutputSchema = VenueSchema;

/** TypeScript type for {@link VenueUpdateOutputSchema}. */
export type VenueUpdateOutput = z.infer<typeof VenueUpdateOutputSchema>;

// ============================================================================
// DELETE SCHEMAS
// ============================================================================

/**
 * Schema for venue deletion input.
 * Requires ID and optional force flag for hard delete.
 */
export const VenueDeleteInputSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    // Use `.default(false)` only — `.optional().default(false)` is a dead chain:
    // `.default()` already supplies the value when the key is absent; the outer
    // `.optional()` is redundant and confusing. Matches accommodation's pattern.
    force: z.boolean({ message: 'zodError.venue.delete.force.invalidType' }).default(false)
});

/** TypeScript type for {@link VenueDeleteInputSchema}. */
export type VenueDeleteInput = z.infer<typeof VenueDeleteInputSchema>;

/**
 * Schema for venue deletion response.
 * Returns success status and deletion timestamp.
 */
export const VenueDeleteOutputSchema = z.object({
    success: z.boolean({ message: 'zodError.venue.delete.success.required' }).default(true),
    deletedAt: z.date({ message: 'zodError.venue.delete.deletedAt.invalidType' }).optional()
});

/** TypeScript type for {@link VenueDeleteOutputSchema}. */
export type VenueDeleteOutput = z.infer<typeof VenueDeleteOutputSchema>;

// ============================================================================
// RESTORE SCHEMAS
// ============================================================================

/**
 * Schema for venue restoration input.
 * Requires only the venue ID.
 */
export const VenueRestoreInputSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
});

/** TypeScript type for {@link VenueRestoreInputSchema}. */
export type VenueRestoreInput = z.infer<typeof VenueRestoreInputSchema>;

/**
 * Schema for venue restoration response.
 * Returns the complete restored venue object.
 */
export const VenueRestoreOutputSchema = VenueSchema;

/** TypeScript type for {@link VenueRestoreOutputSchema}. */
export type VenueRestoreOutput = z.infer<typeof VenueRestoreOutputSchema>;
