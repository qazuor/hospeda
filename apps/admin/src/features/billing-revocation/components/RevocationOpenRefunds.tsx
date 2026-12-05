import { PermissionEnum } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions, useHasPermission } from '@/hooks/use-user-permissions';
import { ProposedRefundActions } from '../../billing-refunds/components/ProposedRefundActions';
import { formatProposedRefundAmount } from '../../billing-refunds/refund-amount';
import { useSubscriptionOpenRefunds } from '../hooks/useSubscriptionOpenRefunds';
import { formatRevocationInstant } from '../revocation-format';
import { RevocationRefundSettlement } from './RevocationRefundSettlement';

/**
 * Confirm action (administrative action 13) of one REQUESTED refund, whatever its reason
 * (HOS-2786). It reuses the dialog and rules of the proposed refunds screen; only the permission
 * that screen applies at its gate is checked here.
 */
function RevocationRefundConfirm({
    refundId,
    amountMinor
}: {
    readonly refundId: string;
    readonly amountMinor: number;
}) {
    const { locale, t } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.BILLING_REFUND);
    if (!allowed)
        return (
            <p data-testid="subscription-revocation-confirm-forbidden">
                {t('admin-billing.subscriptionRevocation.openRefunds.confirm.noPermission')}
            </p>
        );
    return (
        <section
            data-testid="subscription-revocation-confirm-refund"
            className="space-y-2"
        >
            <p>{t('admin-billing.subscriptionRevocation.openRefunds.confirm.hint')}</p>
            <ProposedRefundActions
                refund={{ refundId, status: 'REQUESTED', closesHeldCharge: false }}
                amountLabel={formatProposedRefundAmount({ amountMinor, currency: null, locale })}
                allowDecline={false}
            />
        </section>
    );
}

/** Props for {@link RevocationOpenRefunds}. RO-RO. */
export interface RevocationOpenRefundsProps {
    /** Subscription whose open refund requests are shown. */
    readonly subscriptionId: string;
}

/**
 * Lists the subscription's RF1 requests so AC:B5:41 can be settled after a reload,
 * when the S36 result held only in memory is gone (D-1 option 2). The query key
 * stays outside `billing-reconciliation` so settlement invalidation preserves success.
 */
export function RevocationOpenRefunds({ subscriptionId }: RevocationOpenRefundsProps) {
    const { locale, t } = useTranslations();
    const allowed = useHasAllPermissions([
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_SETTLE_EXTERNAL
    ]);
    const query = useSubscriptionOpenRefunds({ subscriptionId, enabled: allowed });

    if (!allowed)
        return (
            <p data-testid="subscription-revocation-open-refunds-forbidden">
                {t('admin-billing.subscriptionRevocation.openRefunds.noPermission')}
            </p>
        );

    return (
        <section
            data-testid="subscription-revocation-open-refunds"
            className="space-y-3"
        >
            <h3 className="font-semibold">
                {t('admin-billing.subscriptionRevocation.openRefunds.title')}
            </h3>
            <p>{t('admin-billing.subscriptionRevocation.openRefunds.intro')}</p>
            {query.isLoading ? (
                <p>{t('admin-billing.subscriptionRevocation.openRefunds.loading')}</p>
            ) : query.error ? (
                <p role="alert">
                    {t('admin-billing.subscriptionRevocation.openRefunds.loadError')}
                </p>
            ) : query.data?.items.length === 0 ? (
                <p data-testid="subscription-revocation-open-refunds-empty">
                    {t('admin-billing.subscriptionRevocation.openRefunds.empty')}
                </p>
            ) : (
                <ul className="space-y-3">
                    {query.data?.items.map((item) => (
                        <li
                            data-testid="subscription-revocation-open-refund"
                            data-refund-id={item.refundId}
                            key={item.refundId}
                        >
                            {item.status === 'FAILED' && item.providerRejection ? (
                                <div
                                    role="status"
                                    data-testid="subscription-revocation-failed-refund"
                                    data-refund-id={item.refundId}
                                >
                                    {t(
                                        'admin-billing.subscriptionRevocation.openRefunds.failed.notice',
                                        {
                                            refundId: item.refundId,
                                            at: formatRevocationInstant({
                                                iso: item.providerRejection.rejectedAt,
                                                locale
                                            }),
                                            message: item.providerRejection.message,
                                            detail:
                                                item.providerRejection.detail ??
                                                t(
                                                    'admin-billing.subscriptionRevocation.openRefunds.failed.noDetail'
                                                )
                                        }
                                    )}
                                </div>
                            ) : null}
                            {item.status === 'REQUESTED' ? (
                                <RevocationRefundConfirm
                                    refundId={item.refundId}
                                    amountMinor={item.refundAmount}
                                />
                            ) : null}
                            <RevocationRefundSettlement
                                result={item}
                                failedRefund={item.status === 'FAILED'}
                            />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
