import { z } from 'zod';
import { ContactInfoSchema } from '../../common/contact.schema.js';
import { AccommodationIdSchema } from '../../common/id.schema.js';
import { stripShapeDefaults } from '../../utils/utils.js';
import { AiTextImproveFieldTypeSchema } from '../ai/ai-text-improve.schema.js';
import { AccommodationAmenityAttributesListSchema } from '../amenity/amenity.schema.js';
import { AccommodationFamilyCreateShape } from './accommodation.family-create.schema.js';
import {
    ACCOMMODATION_SLUG_MAX_LENGTH,
    AccommodationExtraInfoSchema,
    AccommodationReadSchema,
    AccommodationSchema
} from './accommodation.schema.js';

/**
 * Accommodation CRUD Schemas
 *
 * This file contains all schemas related to CRUD operations for accommodations:
 * - Create (input/output)
 * - Update (input/output)
 * - Patch (input)
 * - Delete (input/output)
 * - Restore (input/output)
 */

// ============================================================================
// CREATE SCHEMAS
// ============================================================================

/**
 * Schema for creating a new accommodation.
 *
 * Omits auto-generated fields (id, audit timestamps) and makes `slug` optional
 * since it can be auto-generated from the accommodation name.
 *
 * ### Junction sync fields (write-only, SPEC-172)
 *
 * - `amenityIds` — Optional list of amenity UUIDs to associate with the new
 *   accommodation. When provided, the service inserts a row in
 *   `r_accommodation_amenity` for each ID inside the same transaction as the
 *   accommodation insert. Omitting this field (or passing `undefined`) is a
 *   no-op — no junction rows are written.
 *
 * - `featureIds` — Same contract for `r_accommodation_feature`.
 *
 * These fields are **write-only inputs** and are NOT part of `AccommodationSchema`
 * (they do not appear in read responses).
 *
 * All IDs must reference existing catalog rows; unknown IDs cause the entire
 * transaction to roll back with a `VALIDATION_ERROR`.
 */
export const AccommodationCreateInputSchema = AccommodationSchema.omit({
    // Written only by writeTranslationPairs (HOS-2658).
    translationMeta: true,
    id: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    updatedById: true,
    deletedAt: true,
    deletedById: true,
    // Server-managed (HOS-1641): only the PB publication transitions write
    // the publication state — never a create/update input, owner or admin.
    publicationStatus: true,
    // Server-managed (SPEC-237): only the owner's master-toggle endpoint flips this.
    showExternalReputation: true,
    // Server-managed (SPEC-291): only the verify admin action flips these.
    isVerified: true,
    verifiedAt: true,
    verifiedById: true,
    // Server-managed (SPEC-292, renamed SPEC-309 OQ-3; HOS-929): written ONLY
    // by the featured-by-entitlement sync primitives, never through the
    // general create/update path.
    featuredByEntitlement: true
}).extend({
    // HOS-55. Create-only: changing the family later has its own operation. The service checks what
    // each family requires, with `listFamilyCreateProblems`.
    ...AccommodationFamilyCreateShape,
    /** Optional create-time business line selection; omitted values use the catalog preselection. */
    businessLines: z
        .array(z.enum(['standard'], { error: 'zodError.venue.businessLines.invalid' }), {
            error: 'zodError.venue.businessLines.invalidType'
        })
        .optional(),
    slug: z
        .string()
        .min(3, { message: 'zodError.accommodation.slug.min' })
        .max(ACCOMMODATION_SLUG_MAX_LENGTH, { message: 'zodError.accommodation.slug.max' })
        .optional(),
    /**
     * Optional list of amenity UUIDs to associate on create (SPEC-172 write-only).
     * Syncs `r_accommodation_amenity` transactionally alongside the accommodation row.
     * Undefined → no junction rows written.
     */
    amenityIds: z
        .array(z.string().uuid({ message: 'zodError.accommodation.amenityIds.invalidUuid' }))
        .optional(),
    /**
     * Optional list of feature UUIDs to associate on create (SPEC-172 write-only).
     * Syncs `r_accommodation_feature` transactionally alongside the accommodation row.
     * Undefined → no junction rows written.
     */
    featureIds: z
        .array(z.string().uuid({ message: 'zodError.accommodation.featureIds.invalidUuid' }))
        .optional()
});

// Type: Create Input
export type AccommodationCreateInput = z.infer<typeof AccommodationCreateInputSchema>;

/**
 * Schema for accommodation creation response
 * Returns the complete accommodation object
 */
export const AccommodationCreateOutputSchema = AccommodationReadSchema;

// Type: Create Output
export type AccommodationCreateOutput = z.infer<typeof AccommodationCreateOutputSchema>;

// ============================================================================
// UPDATE SCHEMAS
// ============================================================================

/**
 * Schema for updating an accommodation (PUT / PATCH — partial replacement).
 *
 * Omits auto-generated fields and makes all fields partial.
 *
 * ### Junction sync contract (write-only, SPEC-172)
 *
 * Both `amenityIds` and `featureIds` follow the same three-way contract:
 *
 * - `undefined` (field absent) → **leave existing junction rows untouched**.
 *   This is the critical idempotency case: a caller that never mentions
 *   amenities will never accidentally wipe them.
 *
 * - `[]` (empty array) → **delete all** junction rows for this accommodation.
 *
 * - `[id1, id2, …]` → **sync to exactly that set**: rows not in the list are
 *   deleted, missing rows are inserted. Idempotent — running the same update
 *   twice produces the same final state.
 *
 * All mutations run inside ONE database transaction together with the
 * accommodation update. An unknown / non-existent ID rolls back the entire
 * transaction with `VALIDATION_ERROR`; no partial writes occur.
 *
 * These fields are **write-only inputs** and do NOT appear in read responses.
 */
export const AccommodationUpdateInputSchema = z
    .object(
        // Zod 4's `.partial()` does NOT strip `.default()` (unlike Zod 3): without
        // this, a PATCH like `{ name: 'x' }` would arrive at the service carrying
        // injected defaults (`featuredByEntitlement:false`, review stats, etc.),
        // silently overwriting server state (SPEC-217). Stripping the
        // top-level defaults restores correct "absent key = no change" PATCH
        // semantics. See `stripShapeDefaults`.
        stripShapeDefaults(
            AccommodationSchema.omit({
                // Written only by writeTranslationPairs (HOS-2658).
                translationMeta: true,
                id: true,
                createdAt: true,
                updatedAt: true,
                createdById: true,
                updatedById: true,
                deletedAt: true,
                deletedById: true,
                // Server-managed (HOS-1641): only the PB publication transitions
                // write the publication state — never a create/update input.
                publicationStatus: true,
                // Server-managed (SPEC-237): only the owner's master-toggle endpoint flips this.
                showExternalReputation: true,
                // Server-managed (SPEC-291): only the verify admin action flips these.
                isVerified: true,
                verifiedAt: true,
                verifiedById: true,
                // Server-managed (SPEC-292, renamed SPEC-309 OQ-3; HOS-929): written
                // ONLY by the featured-by-entitlement sync primitives, never through
                // the general create/update path.
                featuredByEntitlement: true,
                // HOS-372: the `media` JSONB column was dropped. Photos live in
                // `accommodation_media` and are written through the relational media
                // endpoints; videos travel as the top-level `videos` column, which
                // stays writable here. `media` remains a RESPONSE field, composed
                // from the rows on the way out — it is only the write side that goes.
                // CREATE deliberately keeps it: `_beforeCreate` captures it into
                // `pendingMedia` and `_afterCreate` fans it out into the rows.
                media: true
            }).shape
        )
    )
    .partial()
    .extend({
        businessLines: z
            .array(z.enum(['standard'], { error: 'zodError.venue.businessLines.invalid' }), {
                error: 'zodError.venue.businessLines.invalidType'
            })
            .optional(),
        /**
         * Optional amenity UUID list for junction sync on update (SPEC-172 write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        amenityIds: z
            .array(z.string().uuid({ message: 'zodError.accommodation.amenityIds.invalidUuid' }))
            .optional(),
        /**
         * Optional feature UUID list for junction sync on update (SPEC-172 write-only).
         * undefined → no change | [] → clear all | [ids] → sync to exact set.
         */
        featureIds: z
            .array(z.string().uuid({ message: 'zodError.accommodation.featureIds.invalidUuid' }))
            .optional(),
        /**
         * Optional per-amenity relation attributes (`scope`, `availability`) for
         * junction sync on update (HOS-2058 write-only). See
         * `AccommodationAmenityAttributesListSchema` for the contract.
         */
        amenityAttributes: AccommodationAmenityAttributesListSchema.optional(),
        /**
         * Optional list of AI-assisted field types that were modified by the
         * host via the AI text-improvement panel (SPEC-198.1).
         *
         * When present, the service stores these in the accommodation's
         * `extraInfo` JSONB for audit / analytics. The client converts its
         * `Set<string>` ref to this array before submitting the update.
         *
         * Valid values are members of {@link AiTextImproveFieldTypeSchema}:
         * `'description' | 'summary' | 'faq_answer'`.
         */
        aiAssistedFields: z.array(AiTextImproveFieldTypeSchema).optional(),
        /**
         * HOS-784 stage 2 — published rename opt-in.
         *
         * Owners never send a raw slug. When `true`, a published listing may
         * regenerate its public slug from the new name; when absent/false, the
         * current slug is preserved.
         */
        refreshSlugFromName: z.boolean().optional(),

        /**
         * Deep-partial override for grouped JSONB columns (SPEC-229).
         *
         * The full entity requires `capacity`/`minNights`/`bedrooms`/`bathrooms`
         * (extraInfo). On a PATCH, the caller may touch a single inner field (e.g.
         * only `bedrooms`), and the backend shallow-merges it onto the stored JSONB.
         * Re-deriving these as `.partial()` lets the converter emit a partial group
         * without tripping required-field validation, so omitted siblings are
         * preserved instead of being lost. (`contactInfo` fields are all optional
         * since HOS-190, so `.partial()` there is a no-op kept for symmetry.)
         */
        extraInfo: AccommodationExtraInfoSchema.partial().nullish(),
        contactInfo: ContactInfoSchema.partial().nullish()
    });

// Type: Update Input
export type AccommodationUpdateInput = z.infer<typeof AccommodationUpdateInputSchema>;

/**
 * Schema for partial accommodation updates (PATCH)
 * Same as update but explicitly named for clarity
 */
export const AccommodationPatchInputSchema = AccommodationUpdateInputSchema;

// Type: Patch Input
export type AccommodationPatchInput = z.infer<typeof AccommodationPatchInputSchema>;

/**
 * Schema for accommodation update response
 * Returns the complete updated accommodation object
 */
export const AccommodationUpdateOutputSchema = AccommodationReadSchema;

// Type: Update Output
export type AccommodationUpdateOutput = z.infer<typeof AccommodationUpdateOutputSchema>;

// ============================================================================
// DELETE SCHEMAS
// ============================================================================

/**
 * Schema for accommodation deletion input
 * Requires ID and optional force flag for hard delete
 */
export const AccommodationDeleteInputSchema = z.object({
    id: AccommodationIdSchema,
    force: z
        .boolean({
            message: 'zodError.accommodation.delete.force.invalidType'
        })
        .optional()
        .default(false)
});

// Type: Delete Input
export type AccommodationDeleteInput = z.infer<typeof AccommodationDeleteInputSchema>;

/**
 * Schema for accommodation deletion response
 * Returns success status and deletion timestamp
 */
export const AccommodationDeleteOutputSchema = z.object({
    success: z
        .boolean({
            message: 'zodError.accommodation.delete.success.required'
        })
        .default(true),
    deletedAt: z
        .date({
            message: 'zodError.accommodation.delete.deletedAt.invalidType'
        })
        .optional()
});

// Type: Delete Output
export type AccommodationDeleteOutput = z.infer<typeof AccommodationDeleteOutputSchema>;

// ============================================================================
// RESTORE SCHEMAS
// ============================================================================

/**
 * Schema for accommodation restoration input
 * Requires only the accommodation ID
 */
export const AccommodationRestoreInputSchema = z.object({
    id: AccommodationIdSchema
});

// Type: Restore Input
export type AccommodationRestoreInput = z.infer<typeof AccommodationRestoreInputSchema>;

/**
 * Schema for accommodation restoration response
 * Returns the complete restored accommodation object
 */
export const AccommodationRestoreOutputSchema = AccommodationReadSchema;

// Type: Restore Output
export type AccommodationRestoreOutput = z.infer<typeof AccommodationRestoreOutputSchema>;
