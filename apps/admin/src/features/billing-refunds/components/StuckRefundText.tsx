/**
 * @file StuckRefundText.tsx
 * What the confirmations of the stuck-refund forms say about the refund they act on.
 */

import type { StuckRefund } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import { RefundPaymentText } from './RefundPaymentText';

/**
 * Names the stuck refund a form is about to act on, or warns that nobody can tell whose it is: an
 * id typed by hand can belong to a refund the list does not hold.
 *
 * @param props - The refund as the list returned it, or `undefined` when it is not there.
 */
export function StuckRefundText({ refund }: { readonly refund: StuckRefund | undefined }) {
    const { t } = useTranslations();
    if (!refund)
        return (
            <p
                className="font-medium"
                data-testid="stuck-refund-unlisted"
            >
                {t('admin-billing.proposedRefunds.operateById.unlisted')}
            </p>
        );
    return (
        <div data-testid="stuck-refund-text">
            <strong>
                {t('admin-billing.proposedRefunds.refundOf', {
                    amount: formatMinorUnits({
                        amountMinor: refund.amountMinor,
                        currency: refund.currency
                    })
                })}
            </strong>
            <RefundPaymentText payment={refund.payment.ref} />
        </div>
    );
}
