import { PermissionEnum, type SubscriptionOpenRefund } from '@repo/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions, useHasPermission } from '@/hooks/use-user-permissions';
import { ProposedRefundActions } from '../../billing-refunds/components/ProposedRefundActions';
import { formatProposedRefundAmount } from '../../billing-refunds/refund-amount';
import {
    subscriptionOpenRefundsQueryKey,
    useSubscriptionOpenRefunds
} from '../hooks/useSubscriptionOpenRefunds';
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

/** One open refund: the provider rejection if any, its confirm action and its settlement form. */
function OpenRefundRow({
    item,
    locale,
    t,
    onSettled
}: {
    readonly item: SubscriptionOpenRefund;
    readonly locale: string;
    readonly t: ReturnType<typeof useTranslations>['t'];
    readonly onSettled: (input: { readonly refundId: string; readonly message: string }) => void;
}) {
    return (
        <>
            {item.status === 'FAILED' && item.providerRejection ? (
                <div
                    role="status"
                    data-testid="subscription-revocation-failed-refund"
                    data-refund-id={item.refundId}
                >
                    {t('admin-billing.subscriptionRevocation.openRefunds.failed.notice', {
                        refundId: item.refundId,
                        at: formatRevocationInstant({
                            iso: item.providerRejection.rejectedAt,
                            locale
                        }),
                        message: item.providerRejection.message,
                        detail:
                            item.providerRejection.detail ??
                            t('admin-billing.subscriptionRevocation.openRefunds.failed.noDetail')
                    })}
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
                onSettled={({ message }) => onSettled({ refundId: item.refundId, message })}
            />
        </>
    );
}

/** Props for {@link RevocationOpenRefunds}. RO-RO. */
export interface RevocationOpenRefundsProps {
    /** Subscription whose open refund requests are shown. */
    readonly subscriptionId: string;
}

/**
 * Lists the subscription's RF1 requests so AC:B5:41 can be settled after a reload,
 * when the S36 result held only in memory is gone (D-1 option 2).
 *
 * After a settlement the list is read again (HOS-2788), so a refund that is no longer open, and the
 * provider-rejection notice that went with it, stop showing. The settlement success text is kept
 * here, by refund id, because the settled row may be gone from the refreshed list. The query key
 * stays outside `billing-reconciliation` so the settlement mutation's own invalidation does not
 * refresh the list before that text has been kept.
 */
export function RevocationOpenRefunds({ subscriptionId }: RevocationOpenRefundsProps) {
    const { locale, t } = useTranslations();
    const allowed = useHasAllPermissions([
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_SETTLE_EXTERNAL
    ]);
    const query = useSubscriptionOpenRefunds({ subscriptionId, enabled: allowed });
    const queryClient = useQueryClient();
    const [settled, setSettled] = useState<ReadonlyMap<string, string>>(() => new Map());
    const handleSettled = useCallback(
        ({ refundId, message }: { readonly refundId: string; readonly message: string }) => {
            setSettled((current) => new Map(current).set(refundId, message));
            void queryClient.invalidateQueries({
                queryKey: subscriptionOpenRefundsQueryKey({ subscriptionId })
            });
        },
        [queryClient, subscriptionId]
    );

    const items = query.data?.items ?? [];
    const liveIds = new Set(items.map((item) => item.refundId));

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
            ) : query.data?.items.length === 0 && settled.size === 0 ? (
                <p data-testid="subscription-revocation-open-refunds-empty">
                    {t('admin-billing.subscriptionRevocation.openRefunds.empty')}
                </p>
            ) : (
                <ul className="space-y-3">
                    {items.map((item) => {
                        const settledMessage = settled.get(item.refundId);
                        // While the refresh runs, the row just settled still holds its old state:
                        // show only its success so the rejection notice never sits beside it.
                        const showRow = settledMessage === undefined || !query.isFetching;
                        return (
                            <li
                                data-testid="subscription-revocation-open-refund"
                                data-refund-id={item.refundId}
                                key={item.refundId}
                            >
                                {settledMessage === undefined ? null : (
                                    <p
                                        role="status"
                                        data-testid="subscription-revocation-settled-refund"
                                    >
                                        {settledMessage}
                                    </p>
                                )}
                                {showRow ? (
                                    <OpenRefundRow
                                        item={item}
                                        locale={locale}
                                        t={t}
                                        onSettled={handleSettled}
                                    />
                                ) : null}
                            </li>
                        );
                    })}
                    {[...settled].map(([refundId, message]) =>
                        liveIds.has(refundId) ? null : (
                            <li
                                data-testid="subscription-revocation-open-refund"
                                data-refund-id={refundId}
                                key={refundId}
                            >
                                <p
                                    role="status"
                                    data-testid="subscription-revocation-settled-refund"
                                >
                                    {message}
                                </p>
                            </li>
                        )
                    )}
                </ul>
            )}
        </section>
    );
}
