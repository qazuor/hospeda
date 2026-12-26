/**
 * @file ListingReviewDimensions.tsx
 * Read-only list of the dimensions a venue or experience reviewer rated
 * (HOS-1877, HOS-3255). The panel never edits dimensions and never compares
 * verticals, listing types or sections.
 */

import type { TranslationKey } from '@repo/i18n';
import { useTranslations } from '@/hooks/use-translations';
import {
    type ReviewedListingVertical,
    resolveListingReviewDimensions
} from '../config/listing-review-dimensions';

/** Props accepted by {@link ListingReviewDimensions}. */
export interface ListingReviewDimensionsProps {
    /** Vertical whose catalog labels the rows. */
    readonly vertical: ReviewedListingVertical;
    /** Per-dimension breakdown of the review. */
    readonly rating: Readonly<Record<string, unknown>> | null | undefined;
}

/**
 * Lists the dimensions a listing review rated, in catalog order.
 *
 * @param props - Component properties.
 * @returns The list, or `null` when the review rated no dimension.
 */
export function ListingReviewDimensions({ vertical, rating }: ListingReviewDimensionsProps) {
    const { t } = useTranslations();
    const dimensions = resolveListingReviewDimensions({ vertical, rating });

    if (dimensions.length === 0) return null;

    return (
        <ul
            aria-label={t('admin-pages.listingReviews.dimensionsLabel')}
            className="mb-4 space-y-1 text-muted-foreground text-sm"
        >
            {dimensions.map((dimension) => (
                <li
                    key={dimension.id}
                    className="flex items-center justify-between gap-2"
                >
                    <span>{t(dimension.labelKey as TranslationKey)}</span>
                    <span>{dimension.value}/5</span>
                </li>
            ))}
        </ul>
    );
}
