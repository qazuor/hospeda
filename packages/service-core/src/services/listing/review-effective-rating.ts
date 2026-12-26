/**
 * review-effective-rating.ts
 *
 * Shared per-review average computation for the listing verticals whose
 * reviews carry a granular dimension breakdown (venue and experience, see
 * `REVIEW_RULES`). One implementation so both services persist the same
 * `averageRating` for the same submission (HOS-2083).
 *
 * @module review-effective-rating
 */

import { REVIEW_RULES } from '@repo/schemas';

/** Verticals that declare review dimensions in `REVIEW_RULES`. */
export type ReviewRatedVertical = keyof typeof REVIEW_RULES;

/** Input of {@link computeEffectiveReviewRating}. */
export interface ComputeEffectiveReviewRatingInput {
    /** Vertical whose declared dimensions are averaged. */
    readonly vertical: ReviewRatedVertical;
    /** The review's validated breakdown. */
    readonly rating: Readonly<Record<string, number | undefined>>;
}

/**
 * Computes a review's average (0-5, 2 decimals): the mean of the catalog
 * dimensions present in its breakdown (HOS-3255).
 *
 * @param params - The vertical and the breakdown.
 * @returns The value to persist as `averageRating` and `overallRating`; 0 when
 *   the breakdown holds no catalog dimension.
 */
export function computeEffectiveReviewRating({
    vertical,
    rating
}: ComputeEffectiveReviewRatingInput): number {
    const values = REVIEW_RULES[vertical].dimensions.flatMap(({ id }) => {
        const value = (rating as Readonly<Record<string, number | undefined>>)[id];
        return value === undefined ? [] : [value];
    });
    if (values.length === 0) return 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.round(mean * 100) / 100;
}
