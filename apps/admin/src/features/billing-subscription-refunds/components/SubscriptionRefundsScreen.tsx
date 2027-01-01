/**
 * @file SubscriptionRefundsScreen.tsx
 * Lists the payments of one subscription, whatever its class, and offers administrative action 14
 * on the ones that can take it, so a refund made outside the flow (e.g. a complement refunded
 * from the MercadoPago panel) is recorded without waiting for the reconciliation sweep (HOS-2929).
 *
 * The screen only reads and presents; the settlement re-checks everything under its own locks.
 * Reading needs `BILLING_SUBSCRIPTION_INSPECT`; the settlement form needs `BILLING_SETTLE_EXTERNAL`
 * (permissions, never roles).
 */

import type { TranslationKey } from '@repo/i18n';
import { PermissionEnum, type SubscriptionPayment } from '@repo/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { Button } from '@/components/ui/button';
import { ExternalRefundSettlementForm } from '@/features/billing-reconciliation/components/ExternalRefundSettlementForm';
import { formatRevocationInstant } from '@/features/billing-revocation/revocation-format';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { formatMinorUnits } from '@/lib/format-helpers';
import {
    subscriptionPaymentsQueryKey,
    useSubscriptionPayments
} from '../hooks/useSubscriptionPayments';

/** Props for {@link SubscriptionRefundsScreen}. RO-RO. */
export interface SubscriptionRefundsScreenProps {
    /** Subscription whose payments are shown. */
    readonly subscriptionId: string;
}

/** One payment: its facts and, when it can take action 14, the settlement form. */
function PaymentRow({
    payment,
    canSettle,
    settledMessage,
    onSettled
}: {
    readonly payment: SubscriptionPayment;
    readonly canSettle: boolean;
    readonly settledMessage: string | undefined;
    readonly onSettled: (input: { readonly paymentId: string; readonly message: string }) => void;
}) {
    const { locale, t } = useTranslations();
    const money = (amountMinor: number) =>
        formatMinorUnits({ amountMinor, currency: payment.currency });
    const statusLabel = t(
        `admin-billing.subscriptionRefunds.statuses.${payment.status}` as TranslationKey
    );
    return (
        <li
            data-testid="subscription-refunds-payment"
            data-payment-id={payment.id}
            data-settleable={payment.settleable}
            className="space-y-2 rounded-md border p-3"
        >
            <p className="font-medium">{statusLabel}</p>
            <EntityRef entity={payment.ref} />
            <p>
                {t('admin-billing.subscriptionRefunds.amount', { amount: money(payment.amount) })}
                {' · '}
                {t('admin-billing.subscriptionRefunds.refunded', {
                    amount: money(payment.refundedAmount)
                })}
                {' · '}
                {t('admin-billing.subscriptionRefunds.factAt', {
                    date: formatRevocationInstant({ iso: payment.factAt, locale })
                })}
            </p>
            {settledMessage ? (
                <p
                    role="status"
                    data-testid="subscription-refunds-settled"
                >
                    {settledMessage}
                </p>
            ) : null}
            {payment.settleable ? (
                canSettle ? (
                    <ExternalRefundSettlementForm
                        // A new refundedAmount remounts the form: after a partial settlement the
                        // payment stays settleable and the next one needs fresh state and prefill.
                        key={`${payment.id}:${payment.refundedAmount}`}
                        idSuffix={payment.id}
                        testId="subscription-refunds-settlement-form"
                        payments={[
                            {
                                paymentId: payment.id,
                                source: 'PAYMENT',
                                amountMinor: payment.amount - payment.refundedAmount,
                                ref: payment.ref
                            }
                        ]}
                        defaultChannel="PROVIDER_PANEL"
                        onSettled={({ message }) => onSettled({ paymentId: payment.id, message })}
                        describeSuccess={({ amount }) =>
                            t('admin-billing.subscriptionRefunds.settled', { amount })
                        }
                    />
                ) : (
                    <p data-testid="subscription-refunds-settle-forbidden">
                        {t('admin-billing.subscriptionRefunds.settleNoPermission')}
                    </p>
                )
            ) : settledMessage ? null : (
                <p data-testid="subscription-refunds-not-settleable">
                    {t('admin-billing.subscriptionRefunds.notSettleable', { status: statusLabel })}
                </p>
            )}
        </li>
    );
}

/**
 * The refunds screen of a subscription: whose it is, its payments and action 14 on each
 * settleable one.
 *
 * After a settlement the list is read again; the success text is kept by payment id because the
 * refreshed payment may no longer be settleable.
 */
export function SubscriptionRefundsScreen({ subscriptionId }: SubscriptionRefundsScreenProps) {
    const { t } = useTranslations();
    const canInspect = useHasPermission(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const canSettle = useHasPermission(PermissionEnum.BILLING_SETTLE_EXTERNAL);
    const query = useSubscriptionPayments({ subscriptionId, enabled: canInspect });
    const queryClient = useQueryClient();
    const [settled, setSettled] = useState<ReadonlyMap<string, string>>(() => new Map());
    const handleSettled = useCallback(
        ({ paymentId, message }: { readonly paymentId: string; readonly message: string }) => {
            setSettled((current) => new Map(current).set(paymentId, message));
            void queryClient.invalidateQueries({
                queryKey: subscriptionPaymentsQueryKey({ subscriptionId })
            });
        },
        [queryClient, subscriptionId]
    );

    if (!canInspect)
        return (
            <p data-testid="subscription-refunds-forbidden">
                {t('admin-billing.subscriptionRefunds.noPermission')}
            </p>
        );

    const items = query.data?.items ?? [];
    return (
        <section
            data-testid="subscription-refunds-screen"
            className="space-y-3"
        >
            <h2 className="font-semibold">{t('admin-billing.subscriptionRefunds.title')}</h2>
            <p>{t('admin-billing.subscriptionRefunds.intro')}</p>
            {query.data && !query.error ? (
                <div data-testid="subscription-refunds-subject">
                    <p className="text-sm">{t('admin-billing.subscriptionRefunds.subject')}</p>
                    <EntityRef
                        entity={query.data.subscription}
                        variant="detail"
                    />
                </div>
            ) : null}
            {query.isLoading ? (
                <p>{t('admin-billing.subscriptionRefunds.loading')}</p>
            ) : query.error ? (
                <div
                    role="alert"
                    className="space-y-2"
                >
                    <p>{t('admin-billing.subscriptionRefunds.loadError')}</p>
                    <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                    >
                        {t('admin-common.listStates.retry')}
                    </Button>
                </div>
            ) : items.length === 0 ? (
                <p data-testid="subscription-refunds-empty">
                    {t('admin-billing.subscriptionRefunds.empty')}
                </p>
            ) : (
                <ul className="space-y-3">
                    {items.map((payment) => (
                        <PaymentRow
                            key={payment.id}
                            payment={payment}
                            canSettle={canSettle}
                            settledMessage={settled.get(payment.id)}
                            onSettled={handleSettled}
                        />
                    ))}
                </ul>
            )}
        </section>
    );
}
