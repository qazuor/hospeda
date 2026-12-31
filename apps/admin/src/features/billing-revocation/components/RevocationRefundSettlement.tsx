import type { EntityRef, SubscriptionRevocationResponse } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import { ExternalRefundSettlementForm } from '@/features/billing-reconciliation/components/ExternalRefundSettlementForm';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { formatTypedRefundAmount } from '../../billing-refunds/components/RefundAmountField';

/** Props for {@link RevocationRefundSettlement}. RO-RO. */
export interface RevocationRefundSettlementProps {
    /** The S36 result in memory, or one open request read back after a reload. */
    readonly result: Pick<SubscriptionRevocationResponse, 'refundId' | 'refundAmount' | 'payment'>;
    /** The payment it returns, named in the form and in its confirmation. */
    readonly payment: EntityRef;
    readonly failedRefund?: boolean;
    /** Called with the success text once the settlement is recorded. */
    readonly onSettled?: (input: { readonly message: string }) => void;
}

/**
 * Offers RF4 for the RF1 created by S36: without B6, that request can only be
 * closed by recording the refund already made outside the flow. The result
 * lives in memory, so this action is available immediately after revocation.
 */
export function RevocationRefundSettlement({
    result,
    payment,
    failedRefund = false,
    onSettled
}: RevocationRefundSettlementProps) {
    const { t } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.BILLING_SETTLE_EXTERNAL);
    if (!allowed)
        return (
            <p data-testid="subscription-revocation-settlement-forbidden">
                {t('admin-billing.subscriptionRevocation.settlement.noPermission')}
            </p>
        );
    const requestedAmount = formatTypedRefundAmount({ amountMinor: result.refundAmount });
    return (
        <section
            data-testid="subscription-revocation-settlement"
            className="space-y-3"
        >
            <h3 className="font-semibold">
                {t(
                    failedRefund
                        ? 'admin-billing.subscriptionRevocation.settlement.failed.title'
                        : 'admin-billing.subscriptionRevocation.settlement.title'
                )}
            </h3>
            <p>
                {t(
                    failedRefund
                        ? 'admin-billing.subscriptionRevocation.settlement.failed.intro'
                        : 'admin-billing.subscriptionRevocation.settlement.intro',
                    { amount: requestedAmount }
                )}
            </p>
            <ExternalRefundSettlementForm
                idSuffix={result.refundId}
                testId="subscription-revocation-settlement-form"
                payments={[
                    {
                        paymentId: result.payment.id,
                        source: result.payment.source,
                        amountMinor: result.refundAmount,
                        ref: payment
                    }
                ]}
                defaultChannel={
                    result.payment.source === 'PAYMENT' ? 'PROVIDER_PANEL' : 'BANK_TRANSFER'
                }
                {...(failedRefund
                    ? { failedRefund: { refundId: result.refundId } }
                    : {
                          requestedRefund: {
                              refundId: result.refundId,
                              amountMinor: result.refundAmount
                          }
                      })}
                {...(onSettled ? { onSettled: ({ message }) => onSettled({ message }) } : {})}
                describeSuccess={({ response, amount }) =>
                    failedRefund
                        ? t('admin-billing.subscriptionRevocation.settlement.failed.success', {
                              amount
                          })
                        : response.closedRequestedRefund
                          ? t('admin-billing.subscriptionRevocation.settlement.success.closed', {
                                amount
                            })
                          : t('admin-billing.subscriptionRevocation.settlement.success.separate', {
                                amount,
                                requested: requestedAmount
                            })
                }
            />
        </section>
    );
}
