/**
 * @file RefundPaymentText.tsx
 * What a confirmation says about the refund it acts on: whose payment it is, what it paid, how much
 * and when. No link and no id.
 */

import type { EntityRef } from '@repo/schemas';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';

/**
 * Names the payment a refund returns, inside the text of a confirmation.
 *
 * @param props - The reference of the payment.
 */
export function RefundPaymentText({ payment }: { readonly payment: EntityRef }) {
    const { t } = useTranslations();
    return (
        <span
            className="mt-2 block"
            data-testid="refund-payment-text"
        >
            {t('admin-billing.proposedRefunds.refundedPayment')}: <EntityRefText entity={payment} />
        </span>
    );
}
