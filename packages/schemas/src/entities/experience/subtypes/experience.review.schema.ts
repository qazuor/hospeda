import { z } from 'zod';
import { reviewRatingSchemaFor } from '../../../catalog/review-dimensions.js';
import { BaseAuditFields } from '../../../common/audit.schema.js';
import { UserIdSchema } from '../../../common/id.schema.js';
import { BaseLifecycleFields } from '../../../common/lifecycle.schema.js';
import { BaseModerationFields } from '../../../common/moderation.schema.js';

const ExperienceReviewRatingSchema = reviewRatingSchemaFor({ vertical: 'experience' });

/**
 * Experience Review Schema — User review for an experience listing.
 *
 * Mirrors the `venueReviewSchema` pattern, with the experience's own dimensions
 * (guide / organization / safety / value, HOS-3255 D-2).
 *
 * Columns match the `experience_reviews` DB table exactly:
 * - `title` (text, nullable) — optional short headline for the review.
 * - `content` (text, nullable) — optional free-text body.
 * - `averageRating` (numeric 3,2) — computed average of the rating breakdown.
 * - `overallRating` (numeric 3,2) — same server-computed value, read by the admin list.
 *
 * Moderation fields are included so the admin can approve or reject reviews
 * before they are surfaced to the public.
 */
export const ExperienceReviewSchema = z.object({
    // Base ID
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Foreign key to the reviewed experience listing
    experienceId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Reviewer reference (nullable: guest reviews without an account are allowed)
    userId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }).nullable(),

    /**
     * Optional short headline / title for the review.
     * Nullable: the reviewer may omit it.
     */
    title: z
        .string()
        .min(3, { message: 'zodError.experience.review.title.min' })
        .max(255, { message: 'zodError.experience.review.title.max' })
        .nullable()
        .optional(),

    /**
     * Free-text review body.
     * Optional; the reviewer may submit a rating-only review.
     * Nullable to match the DB column which allows NULL.
     */
    content: z
        .string()
        .min(10, { message: 'zodError.experience.review.content.min' })
        .max(2000, { message: 'zodError.experience.review.content.max' })
        .nullable()
        .optional(),

    /** Per-dimension star ratings (HOS-3255). */
    rating: ExperienceReviewRatingSchema.nullish(),

    /**
     * Computed average of all granular rating categories (0.00–5.00).
     * Mirrors the `average_rating` numeric(3,2) column; default 0.
     */
    averageRating: z.number().min(0).max(5).default(0),

    /**
     * Server-written copy of `averageRating` (HOS-3255). Never accepted as input.
     */
    overallRating: z.number().min(0).max(5),

    /**
     * Reviewer display name (for guest reviews without a registered account).
     * May be null for authenticated users whose display name comes from the users table.
     */
    reviewerName: z.string().max(100).nullish(),

    /**
     * UUID of the user who last performed a moderation action.
     * Nullable until a moderator acts on the review.
     */
    moderatedById: UserIdSchema.nullish(),

    /**
     * Timestamp of the last moderation action.
     * Nullable until the first moderation action is performed.
     */
    moderatedAt: z.coerce.date().nullish(),

    /**
     * Free-text reason provided by the moderator.
     * Nullable; expected for REJECTED decisions by convention.
     */
    moderationReason: z.string().nullish(),

    // Lifecycle, moderation, and audit
    ...BaseLifecycleFields,
    ...BaseModerationFields,
    ...BaseAuditFields
});

/** TypeScript type for {@link ExperienceReviewSchema}. */
export type ExperienceReview = z.infer<typeof ExperienceReviewSchema>;

// ----------------------------------------------------------------------------
// CRUD Input Schemas
// ----------------------------------------------------------------------------

/**
 * Input schema for creating an experience review.
 *
 * `experienceId` and `rating` are required. The service checks that `rating`
 * holds every dimension. `averageRating` and `overallRating` are
 * server-computed; values sent by a client are stripped.
 */
export const ExperienceReviewCreateInputSchema = z.object({
    experienceId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    rating: ExperienceReviewRatingSchema,
    /** Optional review headline. */
    title: z
        .string()
        .min(3, { message: 'zodError.experience.review.title.min' })
        .max(255, { message: 'zodError.experience.review.title.max' })
        .optional(),
    /** Optional free-text review body. */
    content: z
        .string()
        .min(10, { message: 'zodError.experience.review.content.min' })
        .max(2000, { message: 'zodError.experience.review.content.max' })
        .optional(),
    reviewerName: z.string().max(100).optional()
});

/** TypeScript type for {@link ExperienceReviewCreateInputSchema}. */
export type ExperienceReviewCreateInput = z.infer<typeof ExperienceReviewCreateInputSchema>;

/**
 * Input schema for updating an experience review (partial). A `rating` that is
 * present must be complete (checked by the service).
 */
export const ExperienceReviewUpdateInputSchema = ExperienceReviewCreateInputSchema.omit({
    experienceId: true
}).partial();

/** TypeScript type for {@link ExperienceReviewUpdateInputSchema}. */
export type ExperienceReviewUpdateInput = z.infer<typeof ExperienceReviewUpdateInputSchema>;
