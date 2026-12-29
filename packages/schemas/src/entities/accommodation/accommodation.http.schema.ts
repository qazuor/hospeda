/**
 * Accommodation HTTP Schemas
 *
 * HTTP-compatible schemas for accommodation operations with automatic query string coercion.
 * These schemas handle the conversion from HTTP query parameters (strings) to properly
 * typed objects for the domain layer.
 */
import { z } from 'zod';
import {
    BaseHttpSearchSchema,
    createArrayQueryParam,
    createBooleanQueryParam,
    createEnumArrayQueryParam,
    HttpQueryFields
} from '../../api/http/base-http.schema.js';
import { safeExternalUrl } from '../../common/safe-external-url.schema.js';
import { ACCOMMODATION_FAMILY_FILTERS } from '../../enums/accommodation-family.enum.js';
import { PriceCurrencyEnum } from '../../enums/currency.enum.js';
import { AccommodationTypeEnumSchema, PriceCurrencyEnumSchema } from '../../enums/index.js';
import { phoneNumberSchema, stripShapeDefaults } from '../../utils/utils.js';
import { AccommodationAmenityAttributesListSchema } from '../amenity/amenity.schema.js';
import {
    AccommodationFamilyCreateShape,
    withFamilyCreateRule
} from './accommodation.family-create.schema.js';
import { clearablePostalField } from './accommodation.location.schema.js';
import { HttpMediaCreateSchema, HttpMediaUpdateSchema } from './accommodation.media.http.schema.js';
import { DRAFT_DESCRIPTION_PLACEHOLDER } from './accommodation.publish-requirements.js';
import { AccommodationPoliciesSchema } from './subtypes/accommodation.policies.schema.js';

/**
 * HOS-1938: query strings are case-insensitive for the singular accommodation
 * `type` filter. Trims and upper-cases the raw string so `?type=apartment`
 * reaches the uppercase enum (and the DB `type` column) instead of a Postgres
 * 500, then validates it: a value that is still not in the enum fails with a
 * 400. The array sibling `types` gets the same treatment from
 * `createEnumArrayQueryParam`.
 */
const upperCasedAccommodationType = z
    .string()
    .transform((value) => value.trim().toUpperCase())
    .pipe(AccommodationTypeEnumSchema);

/**
 * HOS-55: `SINGLE` or `MULTI` (complexes and hotels), with the same trimming and
 * upper-casing as `type`. Any other value is a 400.
 */
const upperCasedFamilyFilter = z
    .string()
    .transform((value) => value.trim().toUpperCase())
    .pipe(z.enum(ACCOMMODATION_FAMILY_FILTERS));

/**
 * HTTP-compatible accommodation search schema with automatic coercion
 * Extracted from inline definition and enhanced with proper HTTP patterns
 */
export const AccommodationSearchHttpSchema = BaseHttpSearchSchema.extend({
    // Location filters with HTTP coercion
    destinationId: z.string().uuid().optional(),
    /**
     * HOS-3154: every destination in the subtree of this one, the ancestor
     * included. A department lists its cities' rows this way. Combined with
     * `destinationId` the two narrow together (intersection).
     */
    ancestorId: z.string().uuid().optional(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    radius: z.coerce.number().positive().optional(),
    /**
     * HOS-113 §6.2 — "near POI" proximity search. Resolved server-side to
     * `{ lat, long }`, which feeds the existing `latitude`/`longitude`/`radius`
     * geo path. Mutually exclusive with `poiSlug`; when resolved, takes
     * precedence over any explicit `latitude`/`longitude` in the same request.
     */
    poiId: z.string().uuid().optional(),
    /** HOS-113 §6.2 — slug form of `poiId`. */
    poiSlug: z.string().min(1).max(100).optional(),
    // SPEC-097 — Viewport bbox for listing maps
    bboxNorth: z.coerce.number().min(-90).max(90).optional(),
    bboxSouth: z.coerce.number().min(-90).max(90).optional(),
    bboxEast: z.coerce.number().min(-180).max(180).optional(),
    bboxWest: z.coerce.number().min(-180).max(180).optional(),

    // Price filters with HTTP coercion
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    currency: PriceCurrencyEnumSchema.optional(),
    // Creation timestamp bounds are inclusive in the database query.
    createdAfter: HttpQueryFields.createdAfter(),
    createdBefore: HttpQueryFields.createdBefore(),

    // Capacity filters with HTTP coercion
    minGuests: z.coerce.number().int().min(1).optional(),
    maxGuests: z.coerce.number().int().min(1).optional(),
    minBedrooms: z.coerce.number().int().min(0).optional(),
    maxBedrooms: z.coerce.number().int().min(0).optional(),
    minBathrooms: z.coerce.number().int().min(0).optional(),
    maxBathrooms: z.coerce.number().int().min(0).optional(),

    // Rating filters with HTTP coercion
    minRating: z.coerce.number().min(0).max(5).optional(),
    maxRating: z.coerce.number().min(0).max(5).optional(),

    // Boolean filters with HTTP coercion
    isFeatured: createBooleanQueryParam('Filter featured accommodations'),
    hasPool: createBooleanQueryParam('Filter accommodations with pools'),
    hasWifi: createBooleanQueryParam('Filter accommodations with WiFi'),
    allowsPets: createBooleanQueryParam('Filter pet-friendly accommodations'),
    hasParking: createBooleanQueryParam('Filter accommodations with parking'),
    /**
     * Listing sidebar toggles (HOS-2017). Absent or `true` keeps every row;
     * `false` drops the rows that have no price / no reviews.
     */
    includeNoPrice: createBooleanQueryParam(
        'Include accommodations without a price (false excludes them)'
    ),
    includeNoReviews: createBooleanQueryParam(
        'Include accommodations without reviews (false excludes them)'
    ),

    // Type filters
    type: upperCasedAccommodationType.optional(),
    family: upperCasedFamilyFilter.optional(),

    // Date filters with HTTP coercion
    checkIn: z.coerce.date().optional(),
    checkOut: z.coerce.date().optional(),
    availableFrom: z.coerce.date().optional(),
    availableTo: z.coerce.date().optional(),

    // Text search filters
    name: z.string().optional(),
    description: z.string().optional(),
    address: z.string().optional(),

    // Array filters with HTTP coercion
    types: createEnumArrayQueryParam(
        'Filter by multiple accommodation types',
        AccommodationTypeEnumSchema
    ),
    /**
     * Filter by required amenity UUIDs.
     * Accepts repeated query params (?amenities=uuid1&amenities=uuid2) or
     * comma-separated values (?amenities=uuid1,uuid2).
     * Each value must be a valid UUID v4; invalid UUIDs cause a 400 error.
     */
    amenities: z
        .union([
            // repeated param: Hono passes array directly
            z.array(z.string().uuid()),
            // comma-separated string: coerce to array then validate each element
            z
                .string()
                .transform((val) =>
                    val
                        .split(',')
                        .map((s) => s.trim())
                        .filter((s) => s.length > 0)
                )
                .pipe(z.array(z.string().uuid()))
        ])
        .optional(),
    /**
     * Filter by required feature UUIDs.
     * Accepts repeated query params (?features=uuid1&features=uuid2) or
     * comma-separated values (?features=uuid1,uuid2).
     * Each value must be a valid UUID v4; invalid UUIDs cause a 400 error.
     */
    features: z
        .union([
            z.array(z.string().uuid()),
            z
                .string()
                .transform((val) =>
                    val
                        .split(',')
                        .map((s) => s.trim())
                        .filter((s) => s.length > 0)
                )
                .pipe(z.array(z.string().uuid()))
        ])
        .optional(),
    destinationIds: createArrayQueryParam('Filter by multiple destination IDs'),

    // Include relation flags (opt-in for heavier queries)
    includeAmenities: createBooleanQueryParam('Include accommodation amenities in response'),
    includeFeatures: createBooleanQueryParam('Include accommodation features in response')
});

export type AccommodationSearchHttp = z.infer<typeof AccommodationSearchHttpSchema>;

/**
 * HTTP-compatible accommodation media write contracts.
 *
 * The image/video shapes and the two write-boundary media schemas
 * (`HttpMediaUpdateSchema` for UPDATE / PATCH, `HttpMediaCreateSchema` for
 * CREATE — both reject photos) live in
 * `accommodation.media.http.schema.ts`, extracted there to keep this file
 * under the 500-line ceiling (HOS-372, HOS-3160).
 */

/**
 * The fields of a common listing's creation. The edit (`AccommodationUpdateHttpSchema`) is built
 * from here and not from `AccommodationCreateHttpSchema`: an edit never carries the family.
 */
const AccommodationCreateHttpFieldsSchema = z.object({
    name: z.string().min(1, { message: 'zodError.accommodation.name.required' }).max(200),
    /**
     * Summary — optional short description (SPEC-208 additive).
     * Aligned with `AccommodationSchema.summary` bounds (10–300 chars).
     */
    summary: z
        .string()
        .min(10, { message: 'zodError.accommodation.summary.min' })
        .max(300, { message: 'zodError.accommodation.summary.max' })
        .optional(),
    /**
     * Description — bilateral validation aligned with `AccommodationCreateDraftHttpSchema`
     * and the base `AccommodationSchema.description.min(30)`. When provided, it must
     * be at least 30 chars. Stays `.optional()` so callers can omit it on partial
     * payloads; the service layer either keeps the existing DB value (update) or
     * seeds a placeholder (draft create). See SPEC-143 Finding #9.
     */
    description: z
        .string()
        .min(30, { message: 'zodError.accommodation.description.min' })
        .max(5000, { message: 'zodError.accommodation.description.max' })
        .optional(),
    type: AccommodationTypeEnumSchema,
    address: z.string().min(1, { message: 'zodError.accommodation.address.required' }).max(500),
    latitude: z.coerce
        .number()
        .min(-90, { message: 'zodError.accommodation.location.coordinates.lat.min' })
        .max(90, { message: 'zodError.accommodation.location.coordinates.lat.max' }),
    longitude: z.coerce
        .number()
        .min(-180, { message: 'zodError.accommodation.location.coordinates.long.min' })
        .max(180, { message: 'zodError.accommodation.location.coordinates.long.max' }),

    // Capacity
    // High technical ceilings so large accommodations (hotels, multi-unit
    // complexes) are accepted. The domain schema imposes no max; these caps are
    // anti-abuse guards, not product limits. Per-unit capacity modelling for
    // hotels/complexes is tracked as a dedicated follow-up spec.
    maxGuests: z.coerce
        .number()
        .int()
        .min(1, { message: 'zodError.accommodation.extraInfo.capacity.min' })
        .max(200, { message: 'zodError.accommodation.extraInfo.capacity.max' }),
    bedrooms: z.coerce
        .number()
        .int()
        .min(0, { message: 'zodError.accommodation.extraInfo.bedrooms.min' })
        .max(100, { message: 'zodError.accommodation.extraInfo.bedrooms.max' }),
    bathrooms: z.coerce
        .number()
        .int()
        .min(1, { message: 'zodError.accommodation.extraInfo.bathrooms.min' })
        .max(100, { message: 'zodError.accommodation.extraInfo.bathrooms.max' }),

    // Pricing
    // H-111: whole pesos only, no cents. A DB row like `{"price": 1234.56}`
    // renders on the public sidebar via `Intl.NumberFormat` with
    // `maximumFractionDigits: 0`, which rounds UP — the host typed 1234.56 and
    // the guest is shown $1.235, more than what was set. `.int()` rejects the
    // decimal at the write boundary instead of silently rounding it somewhere
    // downstream. The READ path (`AccommodationPriceReadSchema`, HOS-190) stays
    // untouched so a legacy decimal row already in the DB keeps parsing.
    basePrice: z.coerce
        .number()
        .int({ message: 'zodError.common.price.price.integer' })
        .min(0, { message: 'zodError.accommodation.price.price.min' }),
    // H-167: ARS, matching `accommodation.model.ts`'s documented contract
    // ("stores the nightly base price under `price.price` in ARS") and the
    // public render's own fallback (`PricingSidebar.astro`'s `?? 'ARS'`).
    // Defaulting to USD here was a latent bug — nothing else in the accommodation
    // domain treats USD as the implicit currency.
    currency: PriceCurrencyEnumSchema.default(PriceCurrencyEnum.ARS),

    // Boolean properties
    isAvailable: httpBodyBoolean().default(true),
    allowsPets: httpBodyBoolean().default(false),

    // Relations
    destinationId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    ownerId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Junction sync fields (SPEC-172 / SPEC-208 additive)
    /** Optional amenity UUIDs to associate on create/update (SPEC-172 write-only). */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.accommodation.amenityIds.invalidUuid' }))
        .optional(),
    /** Optional feature UUIDs to associate on create/update (SPEC-172 write-only). */
    featureIds: z
        .array(z.string().uuid({ message: 'zodError.accommodation.featureIds.invalidUuid' }))
        .optional(),

    /**
     * Media (HOS-3160): videos only. Photos are REJECTED on create with
     * `zodError.accommodation.media.photosNotCreatable` — see
     * `HttpMediaCreateSchema` in `accommodation.media.http.schema.ts`. A photo
     * can only be born through OUR upload endpoint, which needs the listing id
     * a create does not have yet, so no create body may carry photos.
     */
    media: HttpMediaCreateSchema.optional(),

    // Contact information (flat fields mapped to ContactInfoSchema in converter)
    phone: phoneNumberSchema('zodError.accommodation.contactInfo.phone.argentina')
        .or(z.literal(''))
        .optional(),
    whatsapp: phoneNumberSchema('zodError.common.contact.phone.argentina')
        .or(z.literal(''))
        .optional(),
    /** Optional landline (HOS-2042). Maps to `contactInfo.workPhone`. */
    landlinePhone: phoneNumberSchema('zodError.common.contact.phone.argentina')
        .or(z.literal(''))
        .optional(),
    email: z
        .string()
        .email({ message: 'zodError.common.contact.personalEmail.invalid' })
        .optional(),
    website: safeExternalUrl('zodError.common.contact.website.invalid').optional(),

    // Social media links (flat fields mapped to SocialNetworkSchema in converter)
    twitter: safeExternalUrl('zodError.common.social.twitter.invalid').nullish(),
    facebook: safeExternalUrl('zodError.common.social.facebook.invalid').nullish(),
    instagram: safeExternalUrl('zodError.common.social.instagram.invalid').nullish(),
    linkedin: safeExternalUrl('zodError.common.social.linkedIn.invalid').nullish(),
    tiktok: safeExternalUrl('zodError.common.social.tiktok.invalid').nullish(),
    youtube: safeExternalUrl('zodError.common.social.youtube.invalid').nullish()
});

const { maxGuests, bedrooms, bathrooms, basePrice } = AccommodationCreateHttpFieldsSchema.shape;

/**
 * HTTP-compatible accommodation creation schema
 * Handles form data and JSON input for creating accommodations via HTTP
 *
 * A complex or hotel (HOS-55) is created without price, capacity, bedrooms nor bathrooms, which
 * come from its units. In a common listing they stay required. `currency` has a default, so one
 * sent for a complex or hotel cannot be told apart and is ignored.
 */
export const AccommodationCreateHttpSchema = withFamilyCreateRule({
    schema: AccommodationCreateHttpFieldsSchema.extend({
        ...AccommodationFamilyCreateShape,
        maxGuests: maxGuests.optional(),
        bedrooms: bedrooms.optional(),
        bathrooms: bathrooms.optional(),
        basePrice: basePrice.optional()
    }),
    derivedFields: ['maxGuests', 'bedrooms', 'bathrooms', 'basePrice'],
    requiredInSingle: { maxGuests, bedrooms, bathrooms, basePrice }
});

export type AccommodationCreateHttp = z.infer<typeof AccommodationCreateHttpSchema>;

/**
 * HTTP-compatible minimal accommodation draft creation schema.
 *
 * Used by the public web "create draft" flow (host onboarding). The required
 * fields (name, summary, type, destinationId) are the bare minimum needed to
 * create a DRAFT. All other fields are OPTIONAL and carry import-provided data
 * when the host triggers an automated import (SPEC-258).
 *
 * Optional fields use the SAME flat field names and coercion rules as
 * `AccommodationCreateHttpSchema` so the existing flat→nested converter
 * (`httpToDomainAccommodationCreateDraft`) can reuse the same mapping logic
 * without reimplementing the nested transformations.
 *
 * The resulting record is always born `publicationStatus: DRAFT` (the model
 * sets it; no HTTP input carries it — HOS-1641).
 *
 * These are the fields without the family rule, for whoever needs to pick some of
 * them. Validate a draft with {@link AccommodationCreateDraftHttpSchema}.
 */
export const AccommodationCreateDraftHttpFieldsSchema = z.object({
    ...AccommodationFamilyCreateShape,

    // --- Required essentials ---
    name: z
        .string()
        .min(3, { message: 'zodError.accommodation.name.min' })
        .max(100, { message: 'zodError.accommodation.name.max' }),
    summary: z
        .string()
        .min(10, { message: 'zodError.accommodation.summary.min' })
        .max(300, { message: 'zodError.accommodation.summary.max' }),
    type: AccommodationTypeEnumSchema,
    destinationId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // --- Optional text fields ---
    /**
     * Long description. When provided must be at least 30 chars (matches the
     * base `AccommodationSchema.description.min(30)` constraint). Omitting it
     * causes the service to seed a placeholder so the DB constraint is satisfied.
     */
    description: z
        .string()
        .min(30, { message: 'zodError.accommodation.description.min' })
        .max(2000, { message: 'zodError.accommodation.description.max' })
        .optional(),

    // --- Optional capacity (→ extraInfo) ---
    /** Maximum number of guests. Maps to `extraInfo.capacity`. */
    maxGuests: z.coerce.number().int().min(1).max(200).optional(),
    /** Number of bedrooms. Maps to `extraInfo.bedrooms`. */
    bedrooms: z.coerce
        .number()
        .int()
        .min(0, { message: 'zodError.accommodation.extraInfo.bedrooms.min' })
        .max(100, { message: 'zodError.accommodation.extraInfo.bedrooms.max' })
        .optional(),
    /** Number of bathrooms. Maps to `extraInfo.bathrooms`. */
    bathrooms: z.coerce
        .number()
        .int()
        .min(1, { message: 'zodError.accommodation.extraInfo.bathrooms.min' })
        .max(100, { message: 'zodError.accommodation.extraInfo.bathrooms.max' })
        .optional(),
    /** Number of beds. Maps to `extraInfo.beds`. */
    beds: z.coerce
        .number()
        .int()
        .min(0, { message: 'zodError.accommodation.extraInfo.beds.min' })
        .max(200, { message: 'zodError.accommodation.extraInfo.beds.max' })
        .optional(),

    // --- Optional pricing (→ price) ---
    /**
     * Base nightly price. Maps to `price.price`.
     *
     * H-111: whole pesos only, no cents — see the identical `.int()` note on
     * `AccommodationCreateHttpFieldsSchema.basePrice` for why.
     */
    basePrice: z.coerce
        .number()
        .int({ message: 'zodError.common.price.price.integer' })
        .min(0)
        .optional(),
    /** Currency code. Maps to `price.currency`. Defaults to USD when basePrice is supplied without it. */
    currency: PriceCurrencyEnumSchema.optional(),

    // --- Optional location (→ location) ---
    /** Latitude in decimal degrees. Maps to `location.coordinates.lat`. */
    latitude: z.coerce.number().min(-90).max(90).optional(),
    /** Longitude in decimal degrees. Maps to `location.coordinates.long`. */
    longitude: z.coerce.number().min(-180).max(180).optional(),
    /** Street name. Maps to `location.street`. */
    street: z
        .string()
        .min(2, { message: 'zodError.accommodation.location.street.min' })
        .max(50, { message: 'zodError.accommodation.location.street.max' })
        .optional(),
    /** Street number (string to support "123bis" etc.). Maps to `location.number`. */
    number: z
        .string()
        .min(1, { message: 'zodError.accommodation.location.number.min' })
        .max(10, { message: 'zodError.accommodation.location.number.max' })
        .optional(),

    // --- Optional contact (→ contactInfo) ---
    /** Mobile phone. Maps to `contactInfo.mobilePhone`. */
    phone: phoneNumberSchema('zodError.accommodation.contactInfo.phone.argentina')
        .or(z.literal(''))
        .optional(),
    /** Website URL. Maps to `contactInfo.website`. */
    website: safeExternalUrl('zodError.common.contact.website.invalid').optional(),

    // --- Optional amenity junction (SPEC-172) ---
    /**
     * UUID list of amenities to sync on creation. When provided, the service
     * inserts rows in `r_accommodation_amenity` transactionally.
     * Undefined → no junction rows written.
     */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.accommodation.amenityIds.invalidUuid' }))
        .optional()
});

/**
 * {@link AccommodationCreateDraftHttpFieldsSchema} plus what each family requires and rejects
 * (HOS-55): a complex or hotel names its units and has no price, capacity nor rooms of its own.
 */
export const AccommodationCreateDraftHttpSchema = withFamilyCreateRule({
    schema: AccommodationCreateDraftHttpFieldsSchema,
    derivedFields: ['maxGuests', 'bedrooms', 'bathrooms', 'beds', 'basePrice', 'currency']
});

export type AccommodationCreateDraftHttp = z.infer<typeof AccommodationCreateDraftHttpSchema>;

/**
 * HTTP-compatible accommodation update schema
 * Handles partial updates via HTTP PATCH requests
 */
// Zod 4 .partial() keeps .default(); strip them so absent keys = no change (SPEC-217).
export const AccommodationUpdateHttpSchema = z
    .object(stripShapeDefaults(AccommodationCreateHttpFieldsSchema.shape))
    .partial()
    .omit({
        ownerId: true // Owner cannot be changed after creation
    })
    .extend({
        /** Blank or null clears the website; omission leaves it unchanged. */
        website: safeExternalUrl('zodError.common.contact.website.invalid')
            .or(z.literal('').transform(() => null))
            .nullish(),
        /**
         * Videos only (HOS-372). Photo fields are rejected here instead of being
         * silently discarded by the service — see `HttpMediaUpdateSchema`.
         *
         * CREATE rejects photos the same way since HOS-3160 (its own
         * `HttpMediaCreateSchema`, message key `photosNotCreatable`): a photo is
         * born approved only through OUR upload endpoint, which needs the
         * listing id a create does not have yet.
         */
        media: HttpMediaUpdateSchema.optional(),
        /**
         * Per-amenity relation attributes (`scope`, `availability`), HOS-2058.
         * UPDATE-only and write-only: passed through to the domain input and
         * applied by the amenity junction sync. See
         * `AccommodationAmenityAttributesListSchema` for the contract.
         */
        amenityAttributes: AccommodationAmenityAttributesListSchema.optional(),
        /**
         * Street name (H-117, G7 smoke). Maps to `location.street`.
         *
         * UPDATE-only, like `number`/`floor`/`apartment` below: the full-create
         * HTTP schema only carries a single flat `address` string, and the exact
         * postal address (as opposed to the approximate one shown to visitors —
         * SPEC-097 strips `location` for every non-owner reader) was writable
         * nowhere post-creation. Owner decision 2026-08-14: the host CAN store the
         * exact address; only its public exposure stays gated by presentation-layer
         * ofuscation, not by withholding the write path.
         *
         * `''` clears a saved value (HOS-910) — see `clearablePostalField`.
         */
        street: clearablePostalField({ field: 'street', min: 2, max: 50 }).optional(),
        /** Street number (H-117, G7 smoke). Maps to `location.number`. */
        number: clearablePostalField({ field: 'number', min: 1, max: 10 }).optional(),
        /**
         * Floor (H-117, G7 smoke). Maps to `location.floor`.
         *
         * Did not exist in ANY HTTP schema before this change, draft included.
         */
        floor: clearablePostalField({ field: 'floor', min: 1, max: 10 }).optional(),
        /**
         * Apartment / unit (H-117, G7 smoke). Maps to `location.apartment`.
         *
         * Did not exist in ANY HTTP schema before this change, draft included.
         */
        apartment: clearablePostalField({ field: 'apartment', min: 1, max: 10 }).optional(),
        /**
         * SEO title override (H-121, G7 smoke). Maps to `seo.title`.
         *
         * The public detail page only reads `seo.title`/`seo.description` as an
         * override on the `es` locale (`pickLocalizedSeo` in `apps/web/src/lib/seo.ts`) —
         * `/en/` and `/pt/` never consult it and fall back to the localized name.
         * No write surface existed anywhere (host or admin) before this field.
         *
         * `''` is accepted and means "no override" — it is what clearing the
         * field in the host editor puts on the wire, and rejecting it made a
         * saved override impossible to remove (HOS-792). See `SeoSchema`.
         */
        seoTitle: z
            .union([
                z.literal(''),
                z
                    .string()
                    .min(30, { message: 'zodError.common.seo.title.min' })
                    .max(60, { message: 'zodError.common.seo.title.max' })
            ])
            .optional(),
        /**
         * SEO description override (H-121, G7 smoke). Maps to `seo.description`.
         *
         * Its default is the accommodation's `summary`, NOT its name — the
         * public page falls back to `accommodation.summary` here (HOS-792).
         */
        seoDescription: z
            .union([
                z.literal(''),
                z
                    .string()
                    .min(70, { message: 'zodError.common.seo.description.min' })
                    .max(160, { message: 'zodError.common.seo.description.max' })
            ])
            .optional(),
        /**
         * HOS-784 stage 2 — published rename opt-in. The server still derives
         * the slug; this boolean only authorizes regenerating it from `name`
         * when the listing is already published.
         */
        refreshSlugFromName: z.boolean().optional(),
        /**
         * Structured house rules (HOS-2060). UPDATE-only, and the one nested
         * object this flat contract carries: the policies have no flat
         * equivalent, and flattening a dozen nested fields into the HTTP shape
         * would only be undone by the converter. It is a PATCH of the stored
         * object: the service shallow-merges it (a key set to `null` is removed,
         * `policies: null` clears the column) and re-validates the merged result
         * (`listing-policies-write.ts` in `@repo/service-core`).
         */
        policies: AccommodationPoliciesSchema.nullable().optional()
    });

export type AccommodationUpdateHttp = z.infer<typeof AccommodationUpdateHttpSchema>;

/**
 * The rules of {@link AccommodationUpdateHttpSchema} that only a common listing must meet (HOS-55).
 *
 * The units of a complex or hotel can have no bathroom and a price with cents, and a client that
 * returns the whole listing sends both back.
 */
export const AccommodationCommonOnlyEditHttpSchema = AccommodationUpdateHttpSchema.pick({
    bathrooms: true,
    basePrice: true
});

/**
 * The body the owner's edit routes accept, before knowing the family of the listing (HOS-55). It is
 * {@link AccommodationUpdateHttpSchema} without {@link AccommodationCommonOnlyEditHttpSchema}, which
 * those routes apply once the listing turns out to be a common one. Any other client validates with
 * the strict schema.
 */
export const AccommodationOwnerEditHttpSchema = AccommodationUpdateHttpSchema.extend({
    bathrooms: z.coerce
        .number()
        .int()
        .min(0, { message: 'zodError.accommodation.extraInfo.bathrooms.min' })
        .max(100, { message: 'zodError.accommodation.extraInfo.bathrooms.max' })
        .optional(),
    basePrice: z.coerce
        .number()
        .min(0, { message: 'zodError.accommodation.price.price.min' })
        .optional()
});

/**
 * HTTP-compatible accommodation query parameters for single accommodation retrieval
 * Used for GET /accommodations/:id type requests
 */
export const AccommodationGetHttpSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    includeReviews: createBooleanQueryParam('Include accommodation reviews'),
    includeAmenities: createBooleanQueryParam('Include accommodation amenities'),
    includeFeatures: createBooleanQueryParam('Include accommodation features'),
    includeHost: createBooleanQueryParam('Include host information'),
    includeAvailability: createBooleanQueryParam('Include availability calendar')
});

export type AccommodationGetHttp = z.infer<typeof AccommodationGetHttpSchema>;

// ============================================================================
// HTTP TO DOMAIN CONVERSION FUNCTIONS
// ============================================================================

import type {
    AccommodationCreateInput,
    AccommodationUpdateInput
} from './accommodation.crud.schema.js';
import type { AccommodationSearch } from './accommodation.query.schema.js';

/**
 * Convert HTTP search parameters to domain search object
 * Only maps fields that exist in both HTTP and domain schemas
 */
export const httpToDomainAccommodationSearch = (
    httpParams: AccommodationSearchHttp
): AccommodationSearch => ({
    // Base pagination and sorting
    page: httpParams.page,
    pageSize: httpParams.pageSize,
    sortBy: httpParams.sortBy,
    sortOrder: httpParams.sortOrder,
    sorts: httpParams.sorts,
    featuredFirst: httpParams.featuredFirst,
    q: httpParams.q,

    // Entity-specific filters that exist in BOTH schemas
    type: httpParams.type,
    types: httpParams.types,
    family: httpParams.family,
    isFeatured: httpParams.isFeatured,
    minPrice: httpParams.minPrice,
    maxPrice: httpParams.maxPrice,
    currency: httpParams.currency,
    createdAfter: httpParams.createdAfter,
    createdBefore: httpParams.createdBefore,
    destinationId: httpParams.destinationId,
    destinationIds: httpParams.destinationIds,
    ancestorId: httpParams.ancestorId,
    latitude: httpParams.latitude,
    longitude: httpParams.longitude,
    radius: httpParams.radius,
    poiId: httpParams.poiId,
    poiSlug: httpParams.poiSlug,
    bboxNorth: httpParams.bboxNorth,
    bboxSouth: httpParams.bboxSouth,
    bboxEast: httpParams.bboxEast,
    bboxWest: httpParams.bboxWest,
    minGuests: httpParams.minGuests,
    maxGuests: httpParams.maxGuests,
    minBedrooms: httpParams.minBedrooms,
    maxBedrooms: httpParams.maxBedrooms,
    minBathrooms: httpParams.minBathrooms,
    maxBathrooms: httpParams.maxBathrooms,
    minRating: httpParams.minRating,
    maxRating: httpParams.maxRating,
    includeNoPrice: httpParams.includeNoPrice,
    includeNoReviews: httpParams.includeNoReviews,
    amenities: httpParams.amenities,
    features: httpParams.features,
    includeAmenities: httpParams.includeAmenities,
    includeFeatures: httpParams.includeFeatures,
    checkIn: httpParams.checkIn,
    checkOut: httpParams.checkOut

    // Note: ownerId is domain-only. `isAvailable`, `city` and `country` were
    // removed (HOS-1922): nothing ever implemented them.
});

import { httpBodyBoolean } from '../../common/boolean-params.js';
import { ModerationStatusEnum } from '../../enums/moderation-status.enum.js';

// ---------------------------------------------------------------------------
// Media normalisation helper (SPEC-208)
// ---------------------------------------------------------------------------

type HttpImage = {
    url: string;
    caption?: string;
    description?: string;
    alt?: string;
    moderationState?: string;
    publicId?: string;
    width?: number;
    height?: number;
};

type HttpMedia = {
    featuredImage?: HttpImage | null;
    gallery?: HttpImage[];
    videos?: Array<{
        url: string;
        caption?: string;
        description?: string;
        moderationState?: string;
    }>;
} | null;

/**
 * Shape returned by `normaliseHttpMedia` for non-null inputs.
 *
 * Extends the domain's `BaseMediaObjectSchema` shape with `featuredImage: null`
 * to carry the explicit clear-signal from the HTTP layer to the service layer.
 * The service handles the null by setting the JSONB field to null in DB.
 */
type NormalisedMediaObject = {
    /** Normalised featured image. null = host explicitly cleared it. */
    featuredImage?: {
        url: string;
        moderationState: ModerationStatusEnum;
        caption?: string;
        description?: string;
        alt?: string;
    } | null;
    gallery?: {
        url: string;
        moderationState: ModerationStatusEnum;
        caption?: string;
        description?: string;
        alt?: string;
    }[];
    videos?: {
        url: string;
        moderationState: ModerationStatusEnum;
        caption?: string;
        description?: string;
    }[];
};

/**
 * Maps the HTTP `media` field of an UPDATE payload onto the domain's top-level
 * `videos` field (HOS-372).
 *
 * The HTTP boundary still accepts `media` so existing clients keep working — and
 * so `HttpMediaUpdateSchema` can keep REJECTING photo keys explicitly rather than
 * discarding them silently. The domain update surface, however, no longer has a
 * `media` field at all: the JSONB column is gone, photos live in
 * `accommodation_media`, and videos live in their own `videos` column.
 *
 * The three cases are deliberately distinct:
 *  - `media` absent          → `{}`, the column is not touched (PATCH semantics).
 *  - `media: null`           → `{ videos: null }`, an explicit clear.
 *  - `media` without `videos` → `{}`. A payload that only carried photo keys has
 *    nothing to say about videos, and emitting `videos: []` here would wipe them.
 */
function httpMediaToDomainVideos(httpMedia: HttpMedia | undefined): {
    videos?: AccommodationUpdateInput['videos'];
} {
    if (httpMedia === undefined) return {};
    if (httpMedia === null) return { videos: null };
    if (httpMedia.videos === undefined) return {};
    return {
        videos: normaliseHttpMedia(httpMedia)?.videos as AccommodationUpdateInput['videos']
    };
}

/**
 * Normalise an HTTP media payload to the domain shape.
 *
 * - Applies `moderationState: APPROVED` to any image that doesn't supply one
 *   (host uploads are immediately published per SPEC-208 policy).
 * - Strips client-only fields (publicId, width, height) that have no equivalent
 *   in the domain `BaseMediaObjectSchema`.
 * - Passes through null as-is so callers can express "clear media".
 * - Preserves `featuredImage: null` (explicit clear-signal) distinct from
 *   `featuredImage: undefined` (no change).
 */
function normaliseHttpMedia(httpMedia: HttpMedia): NormalisedMediaObject | null {
    if (httpMedia === null) return null;

    const normImage = (
        img: HttpImage
    ): NormalisedMediaObject['gallery'] extends Array<infer T> ? T : never =>
        ({
            url: img.url,
            ...(img.caption === undefined ? {} : { caption: img.caption }),
            ...(img.description === undefined ? {} : { description: img.description }),
            ...(img.alt === undefined ? {} : { alt: img.alt }),
            // Cast is safe: the schema accepts the string enum value; the domain
            // type is ModerationStatusEnum which is a string enum with the same values.
            moderationState: (img.moderationState ??
                ModerationStatusEnum.APPROVED) as ModerationStatusEnum
        }) as NormalisedMediaObject['gallery'] extends Array<infer T> ? T : never;

    const normVideo = (v: {
        url: string;
        caption?: string;
        description?: string;
    }): NormalisedMediaObject['videos'] extends Array<infer T> ? T : never =>
        ({
            url: v.url,
            ...(v.caption === undefined ? {} : { caption: v.caption }),
            ...(v.description === undefined ? {} : { description: v.description }),
            // HOS-3168: the server always sets the state; a caller's is ignored.
            moderationState: ModerationStatusEnum.APPROVED
        }) as NormalisedMediaObject['videos'] extends Array<infer T> ? T : never;

    const result: NormalisedMediaObject = {};
    if (httpMedia.featuredImage != null) {
        result.featuredImage = normImage(httpMedia.featuredImage);
    } else if (httpMedia.featuredImage === null) {
        // Explicit null → signal the service to clear the field.
        result.featuredImage = null;
    }
    if (httpMedia.gallery !== undefined) {
        result.gallery = httpMedia.gallery.map(normImage);
    }
    if (httpMedia.videos !== undefined) {
        result.videos = httpMedia.videos.map(normVideo);
    }
    return result;
}

/**
 * Drops the photo keys from a normalised media object, keeping the explicit
 * `null` clear-signal and `videos` (HOS-3160).
 *
 * Defensive belt-and-braces: the HTTP boundary (`HttpMediaCreateSchema`)
 * already rejects photos on create, but this converter is also called with
 * hand-built domain inputs by future callers that may bypass the HTTP schema.
 * Before HOS-3160 a photo that slipped through here reached
 * `AccommodationService._afterCreate` → `syncAccommodationMedia`, which wrote
 * it into `accommodation_media` with the caller's `moderationState` or the
 * default `APPROVED` — the moderation bypass this closes. After the strip the
 * only payload left is one the shadow-write cannot turn into photo rows.
 *
 * @param media - The normalised media object, or `null` (explicit clear).
 * @returns The same object with `featuredImage` / `gallery` removed.
 */
function stripNormalisedMediaPhotos(
    media: NormalisedMediaObject | null
): NormalisedMediaObject | null {
    if (media === null) return null;
    const { featuredImage: _featured, gallery: _gallery, ...withoutPhotos } = media;
    return withoutPhotos;
}

/**
 * The family fields of a complex or hotel. Nothing for a common listing: its input stays the one it
 * was before the families existed, and the column default is `SINGLE`.
 */
function httpToDomainFamily({
    family,
    unitNoun,
    plannedUnitCount
}: Pick<AccommodationCreateDraftHttp, 'family' | 'unitNoun' | 'plannedUnitCount'>): Pick<
    AccommodationCreateInput,
    'family' | 'unitNoun' | 'plannedUnitCount'
> {
    if (family === undefined || family === 'SINGLE') return {};
    return {
        family,
        ...(unitNoun === undefined ? {} : { unitNoun }),
        ...(plannedUnitCount === undefined ? {} : { plannedUnitCount })
    };
}

/**
 * Convert HTTP create data to domain create input
 * Transforms HTTP form/JSON data to domain object with proper nested structures
 */
export const httpToDomainAccommodationCreate = (
    httpData: AccommodationCreateHttp
): AccommodationCreateInput => ({
    // Basic required fields
    name: httpData.name,
    // Use explicit summary if supplied; otherwise generate from description or name
    summary: httpData.summary ?? (httpData.description?.substring(0, 300) || httpData.name),
    description: httpData.description ?? '', // Required field, provide default
    type: httpData.type,
    destinationId: httpData.destinationId,
    ownerId: httpData.ownerId,
    // Required fields with sensible defaults. The publication state is not an
    // input: the listing is born DRAFT and only the PB transitions move it.
    reviewsCount: 0,
    averageRating: 0,

    // ✅ COMPLETED: Proper nested object structures

    // Location mapping from flat HTTP fields to AccommodationLocationSchema (postal address only).
    // Geographic context (city, state, country) is derived from the destination relation.
    location: {
        coordinates: {
            lat: httpData.latitude.toString(),
            long: httpData.longitude.toString()
        }
    },

    // HOS-55: family, word and planned count of a complex or hotel
    ...httpToDomainFamily(httpData),

    // Price mapping from flat HTTP fields to nested domain structure. A complex or hotel has none.
    ...(httpData.basePrice === undefined
        ? {}
        : { price: { price: httpData.basePrice, currency: httpData.currency } }),

    // Contact info mapping from flat HTTP fields to nested ContactInfoSchema.
    // Omit each key when its HTTP field is undefined (matches the draft-create
    // and update converters below) — `mobilePhone: httpData.phone || ''` used
    // to inject an empty string whenever phone was absent but a sibling field
    // (whatsapp/email/website) was present, which then fails
    // `ContactInfoSchema.mobilePhone`'s shared phone validation
    // even though the host never touched the phone field at all (HOS-190).
    ...(httpData.phone !== undefined ||
    httpData.whatsapp !== undefined ||
    httpData.landlinePhone !== undefined ||
    httpData.email !== undefined ||
    httpData.website !== undefined
        ? {
              contactInfo: {
                  ...(httpData.phone === undefined ? {} : { mobilePhone: httpData.phone || null }),
                  ...(httpData.whatsapp === undefined
                      ? {}
                      : { whatsapp: httpData.whatsapp || null }),
                  ...(httpData.landlinePhone === undefined
                      ? {}
                      : { workPhone: httpData.landlinePhone || null }),
                  ...(httpData.email === undefined ? {} : { personalEmail: httpData.email }),
                  ...(httpData.website === undefined ? {} : { website: httpData.website })
              }
          }
        : {}),

    // Social networks mapping from flat HTTP fields to nested SocialNetworkSchema
    ...(httpData.twitter !== undefined ||
    httpData.facebook !== undefined ||
    httpData.instagram !== undefined ||
    httpData.linkedin !== undefined ||
    httpData.tiktok !== undefined ||
    httpData.youtube !== undefined
        ? {
              socialNetworks: {
                  twitter: httpData.twitter,
                  facebook: httpData.facebook,
                  instagram: httpData.instagram,
                  linkedIn: httpData.linkedin,
                  tiktok: httpData.tiktok,
                  youtube: httpData.youtube
              }
          }
        : {}),

    // Extra info mapping from flat HTTP fields to nested domain structure
    extraInfo: {
        // Absent only in a complex or hotel (HOS-55): the schema requires them in a common listing
        ...(httpData.maxGuests === undefined ? {} : { capacity: httpData.maxGuests }),
        ...(httpData.bedrooms === undefined ? {} : { bedrooms: httpData.bedrooms }),
        ...(httpData.bathrooms === undefined ? {} : { bathrooms: httpData.bathrooms }),
        extraInfo: [] // Default empty array
    },
    // HOS-2060: the minimum stay is a policy. `minNights: 1` keeps a new
    // listing publishable; the service adds the default payment methods.
    policies: { minNights: 1 },

    // Junction sync (SPEC-172 / SPEC-208 additive): pass through when provided
    ...(httpData.amenityIds === undefined ? {} : { amenityIds: httpData.amenityIds }),
    ...(httpData.featureIds === undefined ? {} : { featureIds: httpData.featureIds }),

    // Media (HOS-3160): photos are DROPPED defensively — see
    // `stripNormalisedMediaPhotos`. The HTTP boundary rejects them
    // (`zodError.accommodation.media.photosNotCreatable`); this strip keeps a
    // caller that bypasses the HTTP schema from ever reaching the
    // `_afterCreate` photo fan-out with a caller-chosen URL / state.
    // `null` here stays the explicit clear-signal; `{}` and video-only media
    // pass through unchanged (the shadow-write inserts no rows for them).
    // The Zod type models featuredImage as `Image | undefined` — the
    // null-as-clear convention is a service-layer protocol not reflected in
    // the static schema type.
    ...(httpData.media === undefined
        ? {}
        : {
              media: stripNormalisedMediaPhotos(
                  normaliseHttpMedia(httpData.media)
              ) as AccommodationCreateInput['media']
          }),

    // HOS-372: `media` above survives on CREATE because `_afterCreate` fans its
    // PHOTOS out into `accommodation_media`. That shadow-write ignores videos, and
    // the `media` key itself is dropped on the way to the INSERT (verified against
    // the DB: no error, the key just vanishes), so videos sent inside the blob
    // would be lost without this second emission onto the real column.
    ...httpMediaToDomainVideos(httpData.media)
});

/**
 * Convert minimal HTTP draft input into a domain create input.
 *
 * Used by the protected "create draft" endpoint (host onboarding). The caller
 * (route handler) is responsible for injecting `ownerId` from the authenticated
 * actor before passing the result to the service layer.
 *
 * Required fields (name, summary, type, destinationId) are always mapped.
 * Optional import-provided fields (capacity, bedrooms, bathrooms, beds, price,
 * coordinates, street, number, phone, website, amenityIds) are mapped
 * conditionally — only when present — using the same flat→nested logic as
 * `httpToDomainAccommodationCreate` (SPEC-258 single source of truth).
 *
 * Forced server-side overrides:
 * - `ownerId`: always injected from the authenticated actor
 *
 * The publication state is not part of the input: the listing is born
 * `DRAFT` and only the PB publication transitions move it (HOS-1641).
 *
 * @param httpData - Validated HTTP draft input.
 * @param ownerId - Authenticated actor ID (injected by the route handler).
 * @returns Domain create input ready for the service layer.
 */
export const httpToDomainAccommodationCreateDraft = (
    httpData: AccommodationCreateDraftHttp,
    ownerId: string
): AccommodationCreateInput => ({
    // --- Required fields ---
    name: httpData.name,
    summary: httpData.summary,
    description: httpData.description ?? DRAFT_DESCRIPTION_PLACEHOLDER,
    type: httpData.type,
    destinationId: httpData.destinationId,
    ownerId,

    // --- HOS-55: family, word and planned count of a complex or hotel ---
    ...httpToDomainFamily(httpData),

    // --- Forced server-side overrides ---
    reviewsCount: 0,
    averageRating: 0,

    // --- Optional: location (→ location JSONB) ---
    // Emit the `location` block only when at least one location field is present.
    // Mirrors the flat→nested mapping of `httpToDomainAccommodationCreate`.
    ...(httpData.latitude !== undefined ||
    httpData.longitude !== undefined ||
    httpData.street !== undefined ||
    httpData.number !== undefined
        ? {
              location: {
                  ...(httpData.latitude !== undefined && httpData.longitude !== undefined
                      ? {
                            coordinates: {
                                lat: httpData.latitude.toString(),
                                long: httpData.longitude.toString()
                            }
                        }
                      : {}),
                  ...(httpData.street === undefined ? {} : { street: httpData.street }),
                  ...(httpData.number === undefined ? {} : { number: httpData.number })
              }
          }
        : {}),

    // --- Optional: pricing (→ price JSONB) ---
    // H-167: whenever `basePrice` is being set, a `currency` MUST travel with
    // it — defaulting to ARS when the client omitted it — so the row never
    // lands as a bare `{"price": N}` with no unit (the exact shape 2 prod rows
    // have today). A lone `currency` (no `basePrice`) is untouched: it only
    // re-labels an existing stored price and needs no default of its own.
    ...(httpData.basePrice !== undefined || httpData.currency !== undefined
        ? {
              price: {
                  ...(httpData.basePrice === undefined
                      ? {}
                      : {
                            price: httpData.basePrice,
                            currency: httpData.currency ?? PriceCurrencyEnum.ARS
                        }),
                  ...(httpData.basePrice === undefined && httpData.currency !== undefined
                      ? { currency: httpData.currency }
                      : {})
              }
          }
        : {}),

    // --- Optional: contact info (→ contactInfo JSONB) ---
    // For a DRAFT we may only have a website (no phone) or a phone without website.
    // mobilePhone is optional on ContactInfoSchema (HOS-190), so a partial contact
    // object is valid; the cast just keeps the conditional-spread shape aligned with
    // the ContactInfo type. Same pattern as the update path (ContactInfoSchema.partial()).
    ...(httpData.phone !== undefined || httpData.website !== undefined
        ? {
              contactInfo: {
                  ...(httpData.phone === undefined ? {} : { mobilePhone: httpData.phone || null }),
                  ...(httpData.website === undefined ? {} : { website: httpData.website })
              } as AccommodationCreateInput['contactInfo']
          }
        : {}),

    // --- minimum stay (→ policies JSONB, HOS-2060) ---
    // ALWAYS emitted with `minNights: 1`: the publish guard requires a minimum
    // stay, so without this default a self-service draft could never be
    // published (HOS-152). The host changes it from the editor's policies.
    policies: { minNights: 1 },
    // --- capacity (→ extraInfo JSONB) ---
    // Partial: the host completes capacity/bedrooms/bathrooms/beds from the web
    // self-service editor, and the publish guard enforces their presence at
    // DRAFT → ACTIVE. The cast is safe because the DB column is JSONB and the
    // read schema accepts a partial extraInfo (HOS-152).
    extraInfo: {
        ...(httpData.maxGuests === undefined ? {} : { capacity: httpData.maxGuests }),
        ...(httpData.bedrooms === undefined ? {} : { bedrooms: httpData.bedrooms }),
        ...(httpData.bathrooms === undefined ? {} : { bathrooms: httpData.bathrooms }),
        ...(httpData.beds === undefined ? {} : { beds: httpData.beds })
    } as AccommodationCreateInput['extraInfo'],

    // --- Optional: amenity junction sync (SPEC-172 / SPEC-258) ---
    // Pass amenityIds through to the domain input so _beforeCreate captures them
    // in hookState and _afterCreate can run syncAmenityJunction transactionally.
    ...(httpData.amenityIds === undefined ? {} : { amenityIds: httpData.amenityIds })
});

/**
 * Convert HTTP update data to domain update input
 * Transforms HTTP PATCH data to domain object (all fields optional for updates)
 */
export const httpToDomainAccommodationUpdate = (
    httpData: AccommodationUpdateHttp
): AccommodationUpdateInput => ({
    // Only map fields that exist in both schemas.
    name: httpData.name,
    summary: httpData.summary,
    description: httpData.description,
    type: httpData.type,
    destinationId: httpData.destinationId,

    // ✅ COMPLETED: Nested object mappings for location, price, extraInfo

    // Location mapping (SPEC-229 partial-group semantics, extended by H-117 /
    // G7 smoke for street/number/floor/apartment). Postal address only;
    // geographic context comes from the destination relation. Coordinates stay
    // all-or-nothing (only emitted when BOTH lat and long are present) — the
    // web editor's shared section-form hook enforces that pairing client-side —
    // but the address fields are independent of coordinates and of each other.
    ...(httpData.latitude !== undefined ||
    httpData.longitude !== undefined ||
    httpData.street !== undefined ||
    httpData.number !== undefined ||
    httpData.floor !== undefined ||
    httpData.apartment !== undefined
        ? {
              location: {
                  ...(httpData.latitude !== undefined && httpData.longitude !== undefined
                      ? {
                            coordinates: {
                                lat: httpData.latitude?.toString() || '',
                                long: httpData.longitude?.toString() || ''
                            }
                        }
                      : {}),
                  ...(httpData.street === undefined ? {} : { street: httpData.street }),
                  ...(httpData.number === undefined ? {} : { number: httpData.number }),
                  ...(httpData.floor === undefined ? {} : { floor: httpData.floor }),
                  ...(httpData.apartment === undefined ? {} : { apartment: httpData.apartment })
              }
          }
        : {}),

    // Price mapping (SPEC-229): emit a partial group from whatever is present.
    // A lone `currency` (or lone `basePrice`) is preserved-merged onto the
    // stored JSONB instead of being dropped.
    //
    // H-167 exception to "no defaults are injected": whenever `basePrice` is
    // being set, `currency` MUST travel with it — defaulting to ARS when the
    // client omitted it. Without this, a PATCH carrying only `basePrice`
    // shallow-merges a `price` key onto the stored JSONB with no `currency`
    // sibling to inherit from (this is the exact write path that produced the
    // 2 currency-less rows found in prod). A lone `currency` update is
    // untouched: it only re-labels an existing stored price and needs no
    // default of its own.
    ...(httpData.basePrice !== undefined || httpData.currency !== undefined
        ? {
              price: {
                  ...(httpData.basePrice === undefined
                      ? {}
                      : {
                            price: httpData.basePrice,
                            currency: httpData.currency ?? PriceCurrencyEnum.ARS
                        }),
                  ...(httpData.basePrice === undefined && httpData.currency !== undefined
                      ? { currency: httpData.currency }
                      : {})
              }
          }
        : {}),

    // Contact info mapping (SPEC-229): emit only the fields actually provided.
    // Critically, do NOT inject `mobilePhone: ''` when `phone` is absent — that
    // empty-string default would clobber the stored phone via the JSONB merge.
    ...(httpData.phone !== undefined ||
    httpData.whatsapp !== undefined ||
    httpData.landlinePhone !== undefined ||
    httpData.email !== undefined ||
    httpData.website !== undefined
        ? {
              contactInfo: {
                  ...(httpData.phone === undefined ? {} : { mobilePhone: httpData.phone || null }),
                  ...(httpData.whatsapp === undefined
                      ? {}
                      : { whatsapp: httpData.whatsapp || null }),
                  ...(httpData.landlinePhone === undefined
                      ? {}
                      : { workPhone: httpData.landlinePhone || null }),
                  ...(httpData.email === undefined ? {} : { personalEmail: httpData.email }),
                  ...(httpData.website === undefined ? {} : { website: httpData.website })
              }
          }
        : {}),

    // Social networks mapping (SPEC-229): emit only the provided handles so the
    // others are preserved by the shallow merge.
    ...(httpData.twitter !== undefined ||
    httpData.facebook !== undefined ||
    httpData.instagram !== undefined ||
    httpData.linkedin !== undefined ||
    httpData.tiktok !== undefined ||
    httpData.youtube !== undefined
        ? {
              socialNetworks: {
                  ...(httpData.twitter === undefined ? {} : { twitter: httpData.twitter }),
                  ...(httpData.facebook === undefined ? {} : { facebook: httpData.facebook }),
                  ...(httpData.instagram === undefined ? {} : { instagram: httpData.instagram }),
                  ...(httpData.linkedin === undefined ? {} : { linkedIn: httpData.linkedin }),
                  ...(httpData.tiktok === undefined ? {} : { tiktok: httpData.tiktok }),
                  ...(httpData.youtube === undefined ? {} : { youtube: httpData.youtube })
              }
          }
        : {}),

    // Extra info mapping (SPEC-229): emit a partial group from whatever is present.
    // A lone field (e.g. `bedrooms`) is merged and unsent siblings are kept. The
    // minimum stay is not here: it is `policies.minNights` since HOS-2060.
    ...(httpData.maxGuests !== undefined ||
    httpData.bedrooms !== undefined ||
    httpData.bathrooms !== undefined
        ? {
              extraInfo: {
                  ...(httpData.maxGuests === undefined ? {} : { capacity: httpData.maxGuests }),
                  ...(httpData.bedrooms === undefined ? {} : { bedrooms: httpData.bedrooms }),
                  ...(httpData.bathrooms === undefined ? {} : { bathrooms: httpData.bathrooms })
              }
          }
        : {}),

    // Junction sync (SPEC-172 / SPEC-208 additive): pass through when provided
    ...(httpData.amenityIds === undefined ? {} : { amenityIds: httpData.amenityIds }),
    ...(httpData.featureIds === undefined ? {} : { featureIds: httpData.featureIds }),
    // HOS-2058: per-amenity relation attributes, write-only.
    ...(httpData.amenityAttributes === undefined
        ? {}
        : { amenityAttributes: httpData.amenityAttributes }),
    ...(httpData.refreshSlugFromName === undefined
        ? {}
        : { refreshSlugFromName: httpData.refreshSlugFromName }),
    // HOS-2060: policies are already domain-shaped; pass through when present.
    // The service merges them per top-level key; an explicit `null` clears all.
    ...(httpData.policies === undefined ? {} : { policies: httpData.policies }),

    // Media (HOS-372): the domain update surface has no `media` field — the HTTP
    // `media` object carries videos only, and they land on the top-level column.
    ...httpMediaToDomainVideos(httpData.media),

    // SEO override (H-121 / G7 smoke): emit a partial group from whatever is
    // present. `seo` is a shallow-merged JSONB column (accommodation.model.ts
    // `mergeableJsonbColumns`), so sending only `seoTitle` preserves a
    // previously-stored `description` instead of wiping it.
    ...(httpData.seoTitle !== undefined || httpData.seoDescription !== undefined
        ? {
              seo: {
                  ...(httpData.seoTitle === undefined ? {} : { title: httpData.seoTitle }),
                  ...(httpData.seoDescription === undefined
                      ? {}
                      : { description: httpData.seoDescription })
              }
          }
        : {})
});

// ============================================================================
// COMPILE-TIME VALIDATION
// ============================================================================

/**
 * Type-level validation to ensure HTTP→Domain conversion covers all fields
 * These checks will cause TypeScript compilation errors if schemas are inconsistent
 */

// Check 1: All domain search fields are mapped in HTTP conversion
type DomainSearchFields = keyof AccommodationSearch;
type HttpConversionFields = keyof ReturnType<typeof httpToDomainAccommodationSearch>;
type MissingSearchFields = Exclude<DomainSearchFields, HttpConversionFields>;

// This will be 'never' if all fields are mapped, otherwise TypeScript will show missing fields
const _searchFieldsCheck: MissingSearchFields extends never ? true : never =
    true as MissingSearchFields extends never ? true : never;

// Check 2: HTTP search conversion output is compatible with domain type
const _searchTypeCheck: ReturnType<
    typeof httpToDomainAccommodationSearch
> extends AccommodationSearch
    ? true
    : never = true as ReturnType<typeof httpToDomainAccommodationSearch> extends AccommodationSearch
    ? true
    : never;

// Check 3: All domain create fields are mapped in HTTP conversion
type DomainCreateFields = keyof AccommodationCreateInput;
type HttpCreateConversionFields = keyof ReturnType<typeof httpToDomainAccommodationCreate>;
type MissingCreateFields = Exclude<DomainCreateFields, HttpCreateConversionFields>;

const _createFieldsCheck: MissingCreateFields extends never ? true : never =
    true as MissingCreateFields extends never ? true : never;

// Check 4: HTTP create conversion output is compatible with domain type
const _createTypeCheck: ReturnType<
    typeof httpToDomainAccommodationCreate
> extends AccommodationCreateInput
    ? true
    : never = true as ReturnType<
    typeof httpToDomainAccommodationCreate
> extends AccommodationCreateInput
    ? true
    : never;

// Check 5: All domain update fields are mapped in HTTP conversion
type DomainUpdateFields = keyof AccommodationUpdateInput;
type HttpUpdateConversionFields = keyof ReturnType<typeof httpToDomainAccommodationUpdate>;
type MissingUpdateFields = Exclude<DomainUpdateFields, HttpUpdateConversionFields>;

const _updateFieldsCheck: MissingUpdateFields extends never ? true : never =
    true as MissingUpdateFields extends never ? true : never;

// Check 6: HTTP update conversion output is compatible with domain type
const _updateTypeCheck: ReturnType<
    typeof httpToDomainAccommodationUpdate
> extends AccommodationUpdateInput
    ? true
    : never = true as ReturnType<
    typeof httpToDomainAccommodationUpdate
> extends AccommodationUpdateInput
    ? true
    : never;

/**
 * Runtime validation function for development/testing
 * Validates that conversion functions work correctly
 */
export const validateAccommodationSchemaConsistency = () => {
    // These assignments will fail at compile time if schemas are inconsistent
    const searchCheck: typeof _searchFieldsCheck = true;
    const searchTypeCheck: typeof _searchTypeCheck = true;
    const createCheck: typeof _createFieldsCheck = true;
    const createTypeCheck: typeof _createTypeCheck = true;
    const updateCheck: typeof _updateFieldsCheck = true;
    const updateTypeCheck: typeof _updateTypeCheck = true;

    return {
        searchCheck,
        searchTypeCheck,
        createCheck,
        createTypeCheck,
        updateCheck,
        updateTypeCheck
    };
};

// Suppress unused variable warnings for validation checks
void _searchFieldsCheck;
void _searchTypeCheck;
void _createFieldsCheck;
void _createTypeCheck;
void _updateFieldsCheck;
void _updateTypeCheck;
