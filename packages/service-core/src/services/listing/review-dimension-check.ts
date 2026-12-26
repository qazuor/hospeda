/**
 * @file review-dimension-check.ts
 * @description The listing-dependent half of review rating validation (HOS-3255):
 * the schema checks the shape, this checks that the breakdown holds exactly the
 * dimensions that apply to the listing.
 */

import { ServiceErrorCode, validateReviewDimensions } from '@repo/schemas';
import { readListingAccessFacts, resolvePublicBusinessLines } from '@repo/verticals';
import { ServiceError } from '../../types';
import type { ReviewRatedVertical } from './review-effective-rating.js';

/**
 * Rejects a breakdown that does not match the listing's dimensions.
 *
 * @param input.vertical - `venue` or `experience`.
 * @param input.listing - The listing row (business lines and type are read).
 * @param input.rating - The review's breakdown.
 * @throws {ServiceError} VALIDATION_ERROR with reason `DIMENSION_REQUIRED` or
 *   `DIMENSION_NOT_APPLICABLE` and `details.field = rating.<id>`.
 */
export function assertReviewDimensions(input: {
    readonly vertical: ReviewRatedVertical;
    readonly listing: unknown;
    readonly rating: unknown;
}): void {
    const businessLines = resolvePublicBusinessLines({
        vertical: input.vertical,
        type: String((input.listing as { readonly type?: unknown } | null)?.type ?? ''),
        businessLines: readListingAccessFacts({ entity: input.listing })?.businessLines
    });
    const validation = validateReviewDimensions({
        vertical: input.vertical,
        businessLines,
        rating: input.rating
    });
    if (validation.ok) return;
    throw new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'Review rating does not match the dimensions of this listing.',
        { field: validation.field, reason: validation.reason },
        validation.reason
    );
}
