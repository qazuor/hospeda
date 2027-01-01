/**
 * @file ModerationReviewFacts.tsx
 * @description What a moderator reads before deciding (HOS-4586): who a text is about, who wrote
 * it, and the stars and day of a review. Shared by the two host-trade queues.
 */

import type { EntityRef as EntityRefValue } from '@repo/schemas';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';
import { formatShortDate } from '@/lib/format-helpers';

/**
 * One labelled reference: «Proveedor», then its name, what tells it apart and the copy button.
 *
 * @param props - The visible label and the reference.
 */
export function ModerationRef({
    label,
    entity
}: {
    readonly label: string;
    readonly entity: EntityRefValue;
}) {
    return (
        <div className="min-w-0 text-sm">
            <p className="text-muted-foreground text-xs">{label}</p>
            <EntityRef entity={entity} />
        </div>
    );
}

/**
 * The stars of a review, also in words for screen readers, and the day it was written.
 *
 * @param props - The review.
 */
export function ReviewRating({
    review
}: {
    readonly review: { readonly overallRating: number; readonly createdAt: Date | string };
}) {
    const { t } = useTranslations();
    return (
        <span className="text-sm">
            <span aria-hidden="true">
                {'★'.repeat(review.overallRating)}
                {'☆'.repeat(5 - review.overallRating)}
            </span>
            <span className="sr-only">
                {t('host-trades.moderation.reviews.rating', { rating: review.overallRating })}
            </span>{' '}
            <span className="text-muted-foreground text-xs">
                {formatShortDate({ date: review.createdAt })}
            </span>
        </span>
    );
}
