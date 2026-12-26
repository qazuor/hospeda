/**
 * @file listing-review-dimensions.ts
 * Dimensions rated on a venue or experience review, for the admin moderation
 * panel (HOS-1877, HOS-3255).
 *
 * The catalog (`REVIEW_RULES[vertical].dimensions`) decides the dimensions,
 * their order and their labels. Nothing here compares, indexes or searches
 * dimension values, and nothing here compares the vertical (G-FAC-05): the
 * review's `rating` is read with each catalog dimension's own id.
 */

import { REVIEW_RULES } from '@repo/schemas';

/** Verticals whose reviews are rated by the listing catalog. */
export type ReviewedListingVertical = 'venue' | 'experience';

/** One dimension the reviewer actually voted. */
export interface ListingReviewDimension {
    /** Catalog dimension id (the key present in the review's `rating`). */
    readonly id: string;
    /** i18n key of the dimension's label, from the catalog. */
    readonly labelKey: string;
    /** The vote, an integer between 1 and 5. */
    readonly value: number;
}

/**
 * Whether a breakdown value is a usable dimension vote.
 *
 * The schema already rejects `0`, `null` and non-integers, but `items` reaches
 * the panel as `unknown[]` after an unchecked cast, so the helper tolerates a
 * malformed payload instead of rendering `0/5`.
 *
 * @param value - One value read from the review's `rating`.
 * @returns `true` when the value is a finite number of at least 1.
 */
function isVote(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 1;
}

/**
 * Resolves the dimensions rated on a listing review, in catalog order.
 *
 * A missing key means the review did not rate that dimension, so it is simply
 * not listed. A key the catalog does not declare is ignored: there is no local
 * dimension list.
 *
 * @param input - The vertical and the review's optional breakdown.
 * @param input.vertical - Vertical whose catalog orders and labels the rows.
 * @param input.rating - The review's `rating` (may be absent).
 * @returns The rated dimensions with their catalog labels, in catalog order.
 */
export function resolveListingReviewDimensions({
    vertical,
    rating
}: {
    readonly vertical: ReviewedListingVertical;
    readonly rating: Readonly<Record<string, unknown>> | null | undefined;
}): readonly ListingReviewDimension[] {
    return REVIEW_RULES[vertical].dimensions.flatMap((dimension) => {
        const value = rating?.[dimension.id];
        return isVote(value) ? [{ id: dimension.id, labelKey: dimension.labelKey, value }] : [];
    });
}
