/**
 * @file StuckRefundText.tsx
 * What the confirmations of the stuck-refund forms say about the refund they act on.
 */

import type { StuckRefund } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import { RefundPaymentText } from './RefundPaymentText';

/**
 * Names the stuck refund a form is about to act on: its amount, and whose payment it returns.
 *
 * @param props - The refund as the API returned it.
 */
export function StuckRefundText({ refund }: { readonly refund: StuckRefund }) {
    const { t } = useTranslations();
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
