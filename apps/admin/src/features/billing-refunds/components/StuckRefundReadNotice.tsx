/**
 * @file StuckRefundReadNotice.tsx
 * What a stuck-refund form says while it reads a refund typed by id, and when it cannot (HOS-4608).
 */

import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import type { StuckRefundReview } from '../hooks/useStuckRefundReview';

/**
 * Renders the state of the read behind «Revisar»: reading, an id that names no stuck refund, or a
 * failed read with its retry.
 *
 * @param props.review - The review step of the form
 */
export function StuckRefundReadNotice({ review }: { readonly review: StuckRefundReview }) {
    const { t } = useTranslations();
    if (review.isReading)
        return <p role="status">{t('admin-billing.proposedRefunds.operateById.loading')}</p>;
    if (!review.failure) return null;
    return (
        <div
            role="alert"
            className="space-y-2"
            data-testid="stuck-refund-read-failure"
        >
            <p>{t(review.failure.messageKey)}</p>
            {review.failure.canRetry ? (
                <Button
                    variant="outline"
                    onClick={review.open}
                >
                    {t('admin-billing.proposedRefunds.retry')}
                </Button>
            ) : null}
        </div>
    );
}
