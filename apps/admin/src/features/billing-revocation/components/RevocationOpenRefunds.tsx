import { PermissionEnum, type SubscriptionOpenRefund } from '@repo/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions, useHasPermission } from '@/hooks/use-user-permissions';
import { formatMinorUnits } from '@/lib/format-helpers';
import { ProposedRefundActions } from '../../billing-refunds/components/ProposedRefundActions';
import { formatTypedRefundAmount } from '../../billing-refunds/components/RefundAmountField';
import {
    subscriptionOpenRefundsQueryKey,
    useSubscriptionOpenRefunds
} from '../hooks/useSubscriptionOpenRefunds';
import { formatRevocationInstant } from '../revocation-format';
import { RevocationRefundSettlement } from './RevocationRefundSettlement';

/**
 * Tells the operator a refund of a manual payment is never confirmed (the provider cannot send
 * it): it is settled with action 14, through the form below (HOS-2893).
 */
function ManualPaymentSettleOnlyNotice() {
    const { t } = useTranslations();
    return (
        <p data-testid="subscription-revocation-confirm-manual-payment">
            {t('admin-billing.subscriptionRevocation.openRefunds.confirm.manualPayment')}
        </p>
    );
}

/**
 * Confirm action (administrative action 13) of one REQUESTED refund, whatever its reason
 * (HOS-2786). It reuses the dialog and rules of the proposed refunds screen; only the permission
 * that screen applies at its gate is checked here. A refund of a manual payment is never offered
 * confirm, and a 409 saying so replaces the button with the settle-only notice (HOS-2893).
 */
function RevocationRefundConfirm({
    refundId,
    amountMinor,
    payment
}: {
    readonly refundId: string;
    readonly amountMinor: number;
    readonly payment: SubscriptionOpenRefund['payment'];
}) {
    const { t } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.BILLING_REFUND);
    const [settleOnly, setSettleOnly] = useState(payment.source === 'MANUAL_PAYMENT');
    if (settleOnly) return <ManualPaymentSettleOnlyNotice />;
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
                amountLabel={formatMinorUnits({ amountMinor, currency: null })}
                payment={payment.ref}
                allowDecline={false}
                onNotProviderRefundable={() => setSettleOnly(true)}
            />
        </section>
    );
}

/**
 * Normalizes a provider-supplied text: trims it, drops one trailing period so the sentence a
 * template builds around it never doubles it, and reads a blank value as absent (`null`).
 */
function normalizeProviderText(value: string | null): string | null {
    const trimmed = value?.trim().replace(/\.$/, '').trim();
    return trimmed ? trimmed : null;
}

/** The rejected-refund notice; every interpolated value is normalized so no punctuation doubles. */
function formatFailedNotice({
    rejection,
    amountMinor,
    locale,
    t
}: {
    readonly rejection: NonNullable<SubscriptionOpenRefund['providerRejection']>;
    readonly amountMinor: number;
    readonly locale: string;
    readonly t: ReturnType<typeof useTranslations>['t'];
}): string {
    const amount = formatTypedRefundAmount({ amountMinor });
    const at = formatRevocationInstant({ iso: rejection.rejectedAt, locale });
    const prefix = 'admin-billing.subscriptionRevocation.openRefunds.failed';
    const message = normalizeProviderText(rejection.message);
    const detail = normalizeProviderText(rejection.detail);
    if (message === null && detail === null) {
        return t(`${prefix}.noticeUnrecorded`, { amount, at });
    }
    return t(`${prefix}.notice`, {
        amount,
        at,
        message: message ?? t(`${prefix}.noMessage`),
        detail: detail ?? t(`${prefix}.noDetail`)
    });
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
                    {formatFailedNotice({
                        rejection: item.providerRejection,
                        amountMinor: item.refundAmount,
                        locale,
                        t
                    })}
                </div>
            ) : null}
            {item.status === 'REQUESTED' ? (
                <RevocationRefundConfirm
                    refundId={item.refundId}
                    amountMinor={item.refundAmount}
                    payment={item.payment}
                />
            ) : null}
            <RevocationRefundSettlement
                result={item}
                payment={item.payment.ref}
                failedRefund={item.status === 'FAILED'}
                onSettled={({ message }) => onSettled({ refundId: item.refundId, message })}
            />
        </>
    );
}

/**
 * The success text of a settled refund. When the row no longer holds the settlement form it sits
 * inside a `subscription-revocation-settlement` section, the container the form lived in.
 */
function SettledNotice({
    message,
    asSettlement
}: {
    readonly message: string;
    readonly asSettlement: boolean;
}) {
    const status = (
        <p
            role="status"
            data-testid="subscription-revocation-settled-refund"
        >
            {message}
        </p>
    );
    return asSettlement ? (
        <section data-testid="subscription-revocation-settlement">{status}</section>
    ) : (
        status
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
    // One row per refund, in list order, then the settled ones the refreshed list no longer holds:
    // a single keyed list keeps a row mounted while its refund leaves the server's list.
    const liveIds = new Set(items.map((item) => item.refundId));
    const rows: readonly {
        readonly refundId: string;
        readonly item: SubscriptionOpenRefund | undefined;
    }[] = [
        ...items.map((item) => ({ refundId: item.refundId, item })),
        ...[...settled.keys()]
            .filter((refundId) => !liveIds.has(refundId))
            .map((refundId) => ({ refundId, item: undefined }))
    ];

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
                <div
                    role="alert"
                    className="space-y-2"
                >
                    <p>{t('admin-billing.subscriptionRevocation.openRefunds.loadError')}</p>
                    <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                    >
                        {t('admin-common.listStates.retry')}
                    </Button>
                </div>
            ) : query.data?.items.length === 0 && settled.size === 0 ? (
                <p data-testid="subscription-revocation-open-refunds-empty">
                    {t('admin-billing.subscriptionRevocation.openRefunds.empty')}
                </p>
            ) : (
                <ul className="space-y-3">
                    {rows.map(({ refundId, item }) => {
                        const settledMessage = settled.get(refundId);
                        // While the refresh runs, a row just settled still holds its old state:
                        // show only its success so the rejection notice never sits beside it.
                        const showRow =
                            item !== undefined &&
                            (settledMessage === undefined || !query.isFetching);
                        return (
                            <li
                                data-testid="subscription-revocation-open-refund"
                                data-refund-id={refundId}
                                key={refundId}
                            >
                                {settledMessage === undefined ? null : (
                                    <SettledNotice
                                        message={settledMessage}
                                        // The success keeps living in a settlement section of its own
                                        // row until reload, unless the live row still renders one.
                                        asSettlement={!showRow}
                                    />
                                )}
                                {item && showRow ? (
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
                </ul>
            )}
        </section>
    );
}
