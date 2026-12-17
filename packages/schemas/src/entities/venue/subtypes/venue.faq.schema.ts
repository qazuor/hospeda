import { z } from 'zod';
import { SuccessSchema } from '../../../api/result.schema.js';
import {
    BaseFaqPublicSchema,
    BaseFaqSchema,
    FaqChannelVisibilityFields,
    FaqReorderPayloadSchema,
    FaqWithChannelVisibilityCreatePayloadSchema,
    FaqWithChannelVisibilityUpdatePayloadSchema
} from '../../../common/faq.schema.js';

/**
 * venue FAQ Schema — FAQ entity belonging to a venue listing.
 *
 * Mirrors `AccommodationFaqSchema`: extends the shared `BaseFaqSchema` with a
 * venue-specific `id` and `venueId` foreign key.
 * Relationship: 1 venue → N FAQs (1-to-N, not N-to-N).
 */
export const VenueFaqSchema = BaseFaqSchema.extend({
    /** FAQ entity ID (UUID). */
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    /** The venue listing this FAQ belongs to. */
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // HOS-400: channel visibility, adopting the HOS-393 fragment. Required-with-default
    // on read — the DB columns are NOT NULL DEFAULT true, so a row always has a value.
    ...FaqChannelVisibilityFields
});

/** TypeScript type for {@link VenueFaqSchema}. */
export type VenueFaq = z.infer<typeof VenueFaqSchema>;

// ----------------------------------------------------------------------------
// Public Access Schema (SPEC-210)
// ----------------------------------------------------------------------------

/**
 * venue FAQ Public Schema — safe subset for public API responses (SPEC-210).
 *
 * Field set: id, venueId, question, answer, category, displayOrder.
 * Deliberately EXCLUDES audit fields (createdAt, updatedAt, createdById, updatedById,
 * deletedAt, deletedById), lifecycleState, and all internal metadata.
 * Used as the responseSchema for GET /api/v1/public/venues/:venueId/faqs.
 */
export const VenueFaqPublicSchema = BaseFaqPublicSchema.extend({
    /** FAQ entity ID (UUID). */
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    /** The venue listing this FAQ belongs to. */
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    /** HOS-962: whether agent channels may use this FAQ (absent reads as `true`). */
    isUsableByAi: z.boolean().optional()
});

/** TypeScript type for {@link VenueFaqPublicSchema}. */
export type VenueFaqPublic = z.infer<typeof VenueFaqPublicSchema>;

/**
 * Output schema for listing venue FAQs — public variant (SPEC-210).
 * Replaces venueFaqListOutputSchema on the public endpoint.
 */
export const VenueFaqPublicListOutputSchema = z.object({
    faqs: z.array(VenueFaqPublicSchema)
});
export type VenueFaqPublicListOutput = z.infer<typeof VenueFaqPublicListOutputSchema>;

// ----------------------------------------------------------------------------
// Command Input Schemas
// ----------------------------------------------------------------------------

/**
 * Input schema for adding a FAQ to a venue listing.
 */
export const VenueFaqAddInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    faq: FaqWithChannelVisibilityCreatePayloadSchema
});
export type VenueFaqAddInput = z.infer<typeof VenueFaqAddInputSchema>;

/**
 * Input schema for updating a FAQ on a venue listing.
 */
export const VenueFaqUpdateInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    faqId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    faq: FaqWithChannelVisibilityUpdatePayloadSchema
});
export type VenueFaqUpdateInput = z.infer<typeof VenueFaqUpdateInputSchema>;

/**
 * Input schema for removing a FAQ from a venue listing.
 */
export const VenueFaqRemoveInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    faqId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
});
export type VenueFaqRemoveInput = z.infer<typeof VenueFaqRemoveInputSchema>;

/**
 * Input schema for listing FAQs on a venue listing.
 */
export const VenueFaqListInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
});
export type VenueFaqListInput = z.infer<typeof VenueFaqListInputSchema>;

// ----------------------------------------------------------------------------
// Command Output Schemas
// ----------------------------------------------------------------------------

/**
 * Output schema for a single venue FAQ operation (add / update).
 */
export const VenueFaqSingleOutputSchema = z.object({
    faq: VenueFaqSchema
});
export type VenueFaqSingleOutput = z.infer<typeof VenueFaqSingleOutputSchema>;

/**
 * Output schema for listing venue FAQs.
 */
export const VenueFaqListOutputSchema = z.object({
    faqs: z.array(VenueFaqSchema)
});
export type VenueFaqListOutput = z.infer<typeof VenueFaqListOutputSchema>;

/**
 * Output schema for removing a venue FAQ.
 */
export const VenueFaqRemoveOutputSchema = SuccessSchema;

// ----------------------------------------------------------------------------
// Reorder Input Schema (mirrors SPEC-177 pattern)
// ----------------------------------------------------------------------------

/**
 * Service input schema for reordering FAQs on a venue listing.
 * The service validates that all faqId values belong to the given venue.
 */
export const VenueFaqReorderInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    order: FaqReorderPayloadSchema.shape.order
});
export type VenueFaqReorderInput = z.infer<typeof VenueFaqReorderInputSchema>;
