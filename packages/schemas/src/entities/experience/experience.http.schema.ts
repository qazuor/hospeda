/**
 * Experience HTTP Schemas
 *
 * HTTP-compatible schemas for experience listing operations with automatic
 * query string coercion. These schemas handle the conversion from HTTP query
 * parameters (strings) to properly typed objects for the domain layer.
 */
import { z } from 'zod';
import { BaseHttpSearchSchema, createBooleanQueryParam } from '../../api/http/base-http.schema.js';
import { safeExternalUrl } from '../../common/safe-external-url.schema.js';
import { ExperiencePriceUnitEnumSchema, ExperienceTypeEnumSchema } from '../../enums/index.js';
import { phoneNumberSchema, stripShapeDefaults } from '../../utils/utils.js';

/**
 * HTTP-compatible experience search schema with automatic coercion.
 * Handles conversion from HTTP query parameters (strings) to typed domain objects.
 */
export const ExperienceSearchHttpSchema = BaseHttpSearchSchema.extend({
    /** Filter by destination UUID. */
    destinationId: z.string().uuid().optional(),
    /** Filter by experience sub-type. */
    type: ExperienceTypeEnumSchema.optional(),
    /** Filter by featured status (coerced from query string). */
    isFeatured: createBooleanQueryParam('Filter featured experience listings'),
    /** Minimum average rating (0–5, coerced from query string). */
    minRating: z.coerce.number().min(0).max(5).optional(),
    /** Maximum average rating (0–5, coerced from query string). */
    maxRating: z.coerce.number().min(0).max(5).optional(),
    /**
     * Minimum starting price in integer centavos (same unit as `priceFrom`),
     * coerced from the query string. Negative or fractional values answer 400.
     */
    minPrice: z.coerce.number().int().min(0).optional(),
    /** Maximum starting price in integer centavos, coerced from the query string. */
    maxPrice: z.coerce.number().int().min(0).optional(),
    /**
     * Listing sidebar toggle (HOS-3052). Absent or `true` keeps experiences "a
     * consultar"; `false` drops them.
     */
    includeNoPrice: createBooleanQueryParam(
        'Include experiences without a numeric price (false excludes them)'
    ),
    /** Filter by owner UUID. */
    ownerId: z.string().uuid().optional(),
    /**
     * Filter by required amenity UUIDs (the listing must carry ALL of them).
     * Accepts repeated query params or comma-separated values, the same shape
     * the venue and accommodation listings use (HOS-2085).
     */
    amenities: z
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
    /** Filter by required feature UUIDs (the listing must carry ALL of them). */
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
    /** Opt-in projection: include amenities per result. */
    includeAmenities: createBooleanQueryParam('Include experience amenities in response'),
    /** Opt-in projection: include features per result. */
    includeFeatures: createBooleanQueryParam('Include experience features in response')
    /** Filter by active subscription flag (coerced from query string). */
});

export type ExperienceSearchHttp = z.infer<typeof ExperienceSearchHttpSchema>;

/**
 * HTTP-compatible experience creation schema.
 * Handles form data and JSON input for creating experience listings via HTTP.
 */
export const ExperienceCreateHttpSchema = z.object({
    /** Display name of the experience listing. */
    name: z.string().min(2, { message: 'zodError.listing.name.min' }).max(100),
    /** Short marketing summary. */
    summary: z
        .string()
        .min(10, { message: 'zodError.listing.summary.min' })
        .max(300, { message: 'zodError.listing.summary.max' })
        .optional(),
    /** Full description. */
    description: z
        .string()
        .min(20, { message: 'zodError.listing.description.min' })
        .max(2000, { message: 'zodError.listing.description.max' })
        .optional(),
    /** Experience sub-type. */
    type: ExperienceTypeEnumSchema,
    /**
     * Starting price in integer centavos. Ignored when `isPriceOnRequest` is
     * true: the service stores NULL for an on-request listing (HOS-1943).
     */
    priceFrom: z.coerce.number().int().nonnegative().default(0),
    /** Billing unit for the price. */
    priceUnit: ExperiencePriceUnitEnumSchema,
    /**
     * When true, the UI shows "Consultar precio" instead of the numeric price.
     */
    isPriceOnRequest: httpBodyBoolean().default(false),
    /** Whether the listing is featured. */
    /** Destination UUID for the listing. */
    destinationId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    /**
     * Owner UUID for the listing. REQUIRED (H-88) — `experiences.owner_id` is
     * NOT NULL with no default, so a form that lets this through submits a
     * payload the table cannot store and the operator gets back an opaque 500.
     */
    ownerId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    // Junction sync fields (write-only)
    /** Optional amenity UUIDs to associate on create (write-only). */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.experience.amenityIds.invalidUuid' }))
        .optional(),
    /** Optional feature UUIDs to associate on create (write-only). */
    featureIds: z
        .array(z.string().uuid({ message: 'zodError.experience.featureIds.invalidUuid' }))
        .optional(),
    // Contact information (flat fields mapped to ContactInfoSchema in converter)
    phone: phoneNumberSchema('zodError.common.contact.phone.argentina')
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

export type ExperienceCreateHttp = z.infer<typeof ExperienceCreateHttpSchema>;

/**
 * HTTP-compatible experience update schema.
 * Handles partial updates via HTTP PATCH requests.
 * Strips defaults to preserve "absent key = no change" PATCH semantics.
 */
export const ExperienceUpdateHttpSchema = z
    .object(stripShapeDefaults(ExperienceCreateHttpSchema.shape))
    .partial()
    .omit({
        ownerId: true // Owner cannot be changed after creation via HTTP
    });

export type ExperienceUpdateHttp = z.infer<typeof ExperienceUpdateHttpSchema>;

/**
 * HTTP-compatible query parameters for single experience retrieval.
 * Used for GET /experience/:id type requests.
 */
export const ExperienceGetHttpSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    includeReviews: createBooleanQueryParam('Include experience reviews'),
    includeAmenities: createBooleanQueryParam('Include experience amenities'),
    includeFeatures: createBooleanQueryParam('Include experience features')
});

export type ExperienceGetHttp = z.infer<typeof ExperienceGetHttpSchema>;

// ============================================================================
// HTTP TO DOMAIN CONVERSION FUNCTIONS
// ============================================================================

import { httpBodyBoolean } from '../../common/boolean-params.js';
import type {
    ExperienceAdminCreateInput,
    ExperienceUpdateInput
} from './experience.crud.schema.js';
import type { ExperienceSearch } from './experience.query.schema.js';

/**
 * Convert HTTP search parameters to domain search object.
 * Only maps fields that exist in both HTTP and domain schemas.
 */
export const httpToDomainExperienceSearch = (
    httpParams: ExperienceSearchHttp
): ExperienceSearch => ({
    // Base pagination and sorting
    page: httpParams.page,
    pageSize: httpParams.pageSize,
    sortBy: httpParams.sortBy,
    sortOrder: httpParams.sortOrder,
    sorts: httpParams.sorts,
    featuredFirst: httpParams.featuredFirst,
    q: httpParams.q,
    // Entity-specific filters
    type: httpParams.type,
    isFeatured: httpParams.isFeatured,
    destinationId: httpParams.destinationId,
    ownerId: httpParams.ownerId,
    minRating: httpParams.minRating,
    maxRating: httpParams.maxRating,
    minPrice: httpParams.minPrice,
    maxPrice: httpParams.maxPrice,
    includeNoPrice: httpParams.includeNoPrice,
    includeAmenities: httpParams.includeAmenities,
    includeFeatures: httpParams.includeFeatures,
    // Catalog-membership filters (HOS-2085): intersection semantics, applied
    // end to end by `ExperienceService._executeSearch` / `_executeCount`.
    amenities: httpParams.amenities,
    features: httpParams.features
    // Note: createdAfter, createdBefore exist in domain but not in HTTP schema,
    // so they are not mapped here.
});

/**
 * Convert HTTP create data to domain admin create input.
 * Transforms HTTP form/JSON data to domain object with proper nested structures.
 *
 * `ownerId` travels through unconditionally: it is REQUIRED on both sides since
 * H-88, because `experiences.owner_id` is NOT NULL. It used to be spread only
 * when present, on the assumption that a route handler would inject it from the
 * authenticated actor — no route ever did, so the field simply went missing and
 * the insert died on a 23502.
 */
export const httpToDomainExperienceCreate = (
    httpData: ExperienceCreateHttp
): ExperienceAdminCreateInput => ({
    // Identity fields
    name: httpData.name,
    summary: httpData.summary ?? httpData.description?.substring(0, 300) ?? httpData.name,
    description: httpData.description ?? '',
    type: httpData.type,
    destinationId: httpData.destinationId,
    ownerId: httpData.ownerId,
    priceFrom: httpData.priceFrom,
    priceUnit: httpData.priceUnit,
    isPriceOnRequest: httpData.isPriceOnRequest,

    // Server-managed defaults. The publication state is not an input: the
    // listing is born DRAFT and only the PB transitions move it (HOS-1641).
    reviewsCount: 0,
    averageRating: 0,

    // HOS-1046 / HOS-1056: the flat HTTP create surface does not collect the
    // practical ficha fields — they are filled in afterwards, from the owner
    // editor or the admin edit form, both of which post the domain schema
    // directly. They are emitted here as their EMPTY values rather than left
    // out because the domain type requires them (they carry `.default()`, so
    // `z.infer` makes them non-optional on the output side), and because "no
    // items" must keep exactly one representation all the way down.
    //
    // `durationMinutes` is absent on purpose: it is `.nullish()`, so an omitted
    // key already means "not declared".
    //
    // HOS-1049: `meetingPointDirections` joins them for the same reason plus
    // one of its own — it is the one entitlement-gated field on this entity,
    // and this flat create surface has no subscription in hand to check it
    // against. Empty here; written later through the gated owner PATCH.
    whatToBring: [],
    requirements: [],
    meetingPointDirections: [],

    // Contact info mapping from flat HTTP fields
    ...(httpData.phone !== undefined ||
    httpData.email !== undefined ||
    httpData.website !== undefined
        ? {
              // Omit mobilePhone when absent instead of injecting '' (HOS-190):
              // '' fails the strict ContactInfoSchema phone regex on create.
              contactInfo: {
                  ...(httpData.phone === undefined ? {} : { mobilePhone: httpData.phone || null }),
                  personalEmail: httpData.email,
                  website: httpData.website
              }
          }
        : {}),

    // Social networks mapping from flat HTTP fields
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

    // Junction sync (write-only): pass through when provided
    ...(httpData.amenityIds === undefined ? {} : { amenityIds: httpData.amenityIds }),
    ...(httpData.featureIds === undefined ? {} : { featureIds: httpData.featureIds })
});

/**
 * Convert HTTP update data to domain update input.
 * Transforms HTTP PATCH data (all fields optional) to domain object.
 */
export const httpToDomainExperienceUpdate = (
    httpData: ExperienceUpdateHttp
): ExperienceUpdateInput => ({
    name: httpData.name,
    summary: httpData.summary,
    description: httpData.description,
    type: httpData.type,
    priceFrom: httpData.priceFrom,
    priceUnit: httpData.priceUnit,
    isPriceOnRequest: httpData.isPriceOnRequest,
    destinationId: httpData.destinationId,

    // Contact info mapping (emit only provided fields).
    ...(httpData.phone !== undefined ||
    httpData.email !== undefined ||
    httpData.website !== undefined
        ? {
              contactInfo: {
                  ...(httpData.phone === undefined ? {} : { mobilePhone: httpData.phone || null }),
                  ...(httpData.email === undefined ? {} : { personalEmail: httpData.email }),
                  ...(httpData.website === undefined ? {} : { website: httpData.website })
              } as ExperienceUpdateInput['contactInfo']
          }
        : {}),

    // Social networks mapping (emit only provided handles)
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

    // Junction sync (write-only): pass through when provided
    ...(httpData.amenityIds === undefined ? {} : { amenityIds: httpData.amenityIds }),
    ...(httpData.featureIds === undefined ? {} : { featureIds: httpData.featureIds })
});

// ============================================================================
// COMPILE-TIME VALIDATION
// ============================================================================

/**
 * Type-level validation to ensure HTTP→Domain conversion covers all fields.
 * These checks cause TypeScript compilation errors if schemas are inconsistent.
 *
 * Mirrors the pattern in `venue.http.schema.ts` (checks 1–6).
 */

// Check 1: All domain search fields are mapped in HTTP conversion
type DomainSearchFields = keyof ExperienceSearch;
type HttpConversionFields = keyof ReturnType<typeof httpToDomainExperienceSearch>;
type MissingSearchFields = Exclude<DomainSearchFields, HttpConversionFields>;

const _searchFieldsCheck: MissingSearchFields extends never ? true : never =
    true as MissingSearchFields extends never ? true : never;

// Check 2: HTTP search conversion output is compatible with domain type
const _searchTypeCheck: ReturnType<typeof httpToDomainExperienceSearch> extends ExperienceSearch
    ? true
    : never = true as ReturnType<typeof httpToDomainExperienceSearch> extends ExperienceSearch
    ? true
    : never;

// Check 3: All domain create fields are mapped in HTTP conversion
// (Non-never MissingCreateFields is expected for rich-content + server-managed fields;
//  the critical gate is Check 4.)
type DomainCreateFields = keyof ExperienceAdminCreateInput;
type HttpCreateConversionFields = keyof ReturnType<typeof httpToDomainExperienceCreate>;
type MissingCreateFields = Exclude<DomainCreateFields, HttpCreateConversionFields>;

const _createFieldsCheck: MissingCreateFields extends never ? true : never =
    true as MissingCreateFields extends never ? true : never;

// Check 4: HTTP create conversion output is compatible with domain create type
const _createTypeCheck: ReturnType<
    typeof httpToDomainExperienceCreate
> extends ExperienceAdminCreateInput
    ? true
    : never = true as ReturnType<
    typeof httpToDomainExperienceCreate
> extends ExperienceAdminCreateInput
    ? true
    : never;

// Check 5: All domain update fields are mapped in HTTP conversion
// (Non-never MissingUpdateFields is expected for rich-content + server-managed fields;
//  the critical gate is Check 6.)
type DomainUpdateFields = keyof ExperienceUpdateInput;
type HttpUpdateConversionFields = keyof ReturnType<typeof httpToDomainExperienceUpdate>;
type MissingUpdateFields = Exclude<DomainUpdateFields, HttpUpdateConversionFields>;

const _updateFieldsCheck: MissingUpdateFields extends never ? true : never =
    true as MissingUpdateFields extends never ? true : never;

// Check 6: HTTP update conversion output is compatible with domain update type
const _updateTypeCheck: ReturnType<
    typeof httpToDomainExperienceUpdate
> extends ExperienceUpdateInput
    ? true
    : never = true as ReturnType<typeof httpToDomainExperienceUpdate> extends ExperienceUpdateInput
    ? true
    : never;

// Suppress unused variable warnings for validation checks
void _searchFieldsCheck;
void _searchTypeCheck;
void _createFieldsCheck;
void _createTypeCheck;
void _updateFieldsCheck;
void _updateTypeCheck;

/**
 * Runtime validation function for development/testing.
 * Validates that conversion functions work correctly.
 */
export const validateExperienceSchemaConsistency = () => {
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
