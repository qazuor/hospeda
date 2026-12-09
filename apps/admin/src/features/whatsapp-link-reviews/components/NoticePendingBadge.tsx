/**
 * @file NoticePendingBadge.tsx
 * Marks a review whose WhatsApp notice to the requester has not been delivered
 * yet (spec D-5), so the admin knows the requester was not told the outcome.
 */

import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';

/** Renders the "WhatsApp notice pending" indicator. */
export function NoticePendingBadge() {
    const { t } = useTranslations();
    return (
        <Badge
            data-testid="notice-pending"
            variant="outline"
            className="border-amber-400 bg-amber-100 text-amber-900"
        >
            {t('admin-pages.whatsappLinkReviews.noticePending')}
        </Badge>
    );
}
