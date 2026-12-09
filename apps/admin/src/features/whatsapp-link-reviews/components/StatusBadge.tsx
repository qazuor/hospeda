/**
 * @file StatusBadge.tsx
 * Badge of a WhatsApp link review status.
 */

import type { WhatsAppLinkReviewStatus } from '@repo/schemas';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';

const VARIANTS = {
    PENDING: 'outline',
    REVOKED: 'success',
    REJECTED: 'secondary',
    SUPERSEDED: 'secondary'
} as const satisfies Record<WhatsAppLinkReviewStatus, 'outline' | 'success' | 'secondary'>;

/**
 * Renders the translated status of a review.
 *
 * @param props.status - The review status.
 */
export function StatusBadge({ status }: { readonly status: WhatsAppLinkReviewStatus }) {
    const { t } = useTranslations();
    return (
        <Badge variant={VARIANTS[status]}>
            {t(`admin-pages.whatsappLinkReviews.status.${status}`)}
        </Badge>
    );
}
