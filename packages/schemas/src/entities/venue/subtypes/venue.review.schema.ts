import { z } from 'zod';
import { reviewRatingSchemaFor } from '../../../catalog/review-dimensions.js';
import { BaseAuditFields } from '../../../common/audit.schema.js';
import { UserIdSchema } from '../../../common/id.schema.js';
import { BaseLifecycleFields } from '../../../common/lifecycle.schema.js';
import { BaseModerationFields } from '../../../common/moderation.schema.js';

const VenueReviewRatingSchema = reviewRatingSchemaFor({ vertical: 'venue' });

/**
 * venue Review Schema — User review for a venue listing.
 *
 * Mirrors the accommodation review subtype pattern but uses
 * {@link VenueReviewRatingSchema} for the rating breakdown (food / service /
 * ambiance / value) instead of accommodation-specific dimensions.
 *
 * Columns match the `venue_reviews` DB table exactly:
 * - `title` (text, nullable) — optional short headline for the review.
 * - `content` (text, nullable) — optional free-text body.
 * - `averageRating` (numeric 3,2) — computed average of the rating breakdown.
 * - `overallRating` (numeric 3,2) — same server-computed value, read by the admin list.
 *
 * Moderation fields are included so the admin can approve or reject reviews
 * before they are surfaced to the public.
 */
export const VenueReviewSchema = z.object({
    // Base ID
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Foreign key to the reviewed venue listing
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Reviewer reference (nullable: guest reviews without an account are allowed)
    userId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }).nullable(),

    /**
     * Optional short headline / title for the review (mirrors accommodation_reviews.title).
     * Nullable: the reviewer may omit it.
     */
    title: z
        .string()
        .min(3, { message: 'zodError.venue.review.title.min' })
        .max(255, { message: 'zodError.venue.review.title.max' })
        .nullable()
        .optional(),

    /**
     * Free-text review body (mirrors accommodation_reviews.content).
     * Optional; the reviewer may submit a rating-only review.
     * Nullable to match the DB column which allows NULL.
     */
    content: z
        .string()
        .min(10, { message: 'zodError.venue.review.content.min' })
        .max(2000, { message: 'zodError.venue.review.content.max' })
        .nullable()
        .optional(),

    /**
     * Per-dimension star ratings (HOS-3255). The applicable set depends on the
     * venue's business lines; rows from before a line change keep their own keys.
     */
    rating: VenueReviewRatingSchema.nullish(),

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
     * Mirrors the `moderated_by_id` column in `venue_reviews`.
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

/** TypeScript type for {@link VenueReviewSchema}. */
export type VenueReview = z.infer<typeof VenueReviewSchema>;

// ----------------------------------------------------------------------------
// CRUD Input Schemas
// ----------------------------------------------------------------------------

/**
 * Input schema for creating a venue review.
 *
 * `venueId` and `rating` are required. The service checks that `rating` holds
 * exactly the dimensions that apply to the venue. `averageRating` and
 * `overallRating` are server-computed; values sent by a client are stripped.
 */
export const VenueReviewCreateInputSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    rating: VenueReviewRatingSchema,
    /** Optional review headline (mirrors `title` DB column). */
    title: z
        .string()
        .min(3, { message: 'zodError.venue.review.title.min' })
        .max(255, { message: 'zodError.venue.review.title.max' })
        .optional(),
    /** Optional free-text review body (mirrors `content` DB column). */
    content: z
        .string()
        .min(10, { message: 'zodError.venue.review.content.min' })
        .max(2000, { message: 'zodError.venue.review.content.max' })
        .optional(),
    reviewerName: z.string().max(100).optional()
});

/** TypeScript type for {@link VenueReviewCreateInputSchema}. */
export type VenueReviewCreateInput = z.infer<typeof VenueReviewCreateInputSchema>;

/**
 * Input schema for updating a venue review (partial). A `rating` that is present
 * must be complete for the venue (checked by the service).
 */
export const VenueReviewUpdateInputSchema = VenueReviewCreateInputSchema.omit({
    venueId: true
}).partial();

/** TypeScript type for {@link VenueReviewUpdateInputSchema}. */
export type VenueReviewUpdateInput = z.infer<typeof VenueReviewUpdateInputSchema>;
