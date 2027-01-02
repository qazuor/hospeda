import { type AdminSubscriptionDetailHttp, PermissionEnum } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { formatDateWithTime } from '@/lib/format-helpers';
import { useManualInstallments } from '../hooks/useLateManualPayment';
import { DeclareUnpaidDialog } from './DeclareUnpaidDialog';
import { RegisterManualPaymentDialog } from './RegisterManualPaymentDialog';
import { UnallocatedPaymentDialog } from './UnallocatedPaymentDialog';

type Selection =
    | { readonly kind: 'register' | 'declare'; readonly installmentId: string }
    | { readonly kind: 'unallocated' };

const STATUSES = {
    AWAITING: 'admin-billing.subscriptionAdmin.manualInstallments.statuses.AWAITING',
    REGISTERED: 'admin-billing.subscriptionAdmin.manualInstallments.statuses.REGISTERED',
    DECLARED_UNPAID: 'admin-billing.subscriptionAdmin.manualInstallments.statuses.DECLARED_UNPAID'
} as const;

const SECTION_ID = 'pagos-manuales';

/** Lists manual installments for inspection, gating writes separately from reads. */
export function ManualInstallmentsSection({
    subscriptionId,
    subject,
    paymentMethod,
    subscriptionStatus,
    detailRefreshing = false
}: {
    readonly subscriptionId: string;
    /** Owner and plan of the subscription, shown in every confirmation. */
    readonly subject: string;
    readonly paymentMethod: AdminSubscriptionDetailHttp['paymentMethod'];
    readonly subscriptionStatus: AdminSubscriptionDetailHttp['status'];
    readonly detailRefreshing?: boolean;
}) {
    const { t, locale } = useTranslations();
    const permissions = useUserPermissions();
    const manual = paymentMethod === 'MANUAL';
    const canRead = permissions.includes(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const canRegister = permissions.includes(PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT);
    const canDeclare = permissions.includes(PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID);
    const installments = useManualInstallments({ subscriptionId, enabled: manual && canRead });
    const [selected, setSelected] = useState<Selection | null>(null);
    const [uncertain, setUncertain] = useState<ReadonlySet<string>>(() => new Set());
    const section = useRef<HTMLElement>(null);
    const settled = !installments.isPending;
    // The section mounts after the page loads, too late for the browser to follow the anchor.
    useEffect(() => {
        if (settled && window.location.hash === `#${SECTION_ID}`)
            section.current?.scrollIntoView?.();
    }, [settled]);
    if (!manual || !canRead) return null;
    const close = (unknown: boolean) => {
        if (unknown && selected) {
            const target = selected.kind === 'unallocated' ? selected.kind : selected.installmentId;
            setUncertain((previous) => new Set([...previous, target]));
        }
        setSelected(null);
    };
    const items = installments.data ?? [];
    const awaiting = items.find((item) => item.status === 'AWAITING');
    // OPEN_INSTALLMENT plus SUSPENDED and no AWAITING implies MP6 found a latest
    // DECLARED_UNPAID installment. The list also includes non-installment transfers.
    const offerLate =
        subscriptionStatus === 'SUSPENDED' &&
        items.some((item) => item.status === 'DECLARED_UNPAID');
    const alternative =
        installments.isError || installments.isFetching || detailRefreshing
            ? undefined
            : awaiting
              ? uncertain.has(awaiting.id)
                  ? undefined
                  : {
                        label: t(
                            'admin-billing.subscriptionAdmin.manualInstallments.register.title'
                        ),
                        follow: () => setSelected({ kind: 'register', installmentId: awaiting.id })
                    }
              : offerLate
                ? {
                      label: t(
                          'admin-billing.subscriptionAdmin.manualInstallments.unallocated.late'
                      ),
                      follow: () =>
                          requestAnimationFrame(() => {
                              const section = document.getElementById('pago-manual-tardio');
                              section?.focus();
                              section?.scrollIntoView?.();
                          })
                  }
                : undefined;

    return (
        <section
            ref={section}
            id={SECTION_ID}
            className="space-y-3 rounded-md border p-4"
        >
            <h2 className="font-semibold">
                {t('admin-billing.subscriptionAdmin.manualInstallments.title')}
            </h2>
            {canRegister ? (
                <Button
                    variant="outline"
                    disabled={uncertain.has('unallocated')}
                    onClick={() => setSelected({ kind: 'unallocated' })}
                >
                    {t('admin-billing.subscriptionAdmin.manualInstallments.unallocated.title')}
                </Button>
            ) : null}
            {installments.isPending ? (
                <p role="status">
                    {t('admin-billing.subscriptionAdmin.lateManualPayment.loading')}
                </p>
            ) : null}
            {installments.isError ? (
                <div className="space-y-2">
                    <p role="alert">
                        {t('admin-billing.subscriptionAdmin.lateManualPayment.error')}
                    </p>
                    <Button
                        variant="outline"
                        onClick={() => void installments.refetch()}
                    >
                        {t('admin-billing.subscriptionAdmin.detail.retry')}
                    </Button>
                </div>
            ) : null}
            {uncertain.size > 0 ? (
                <p role="alert">
                    {t('admin-billing.subscriptionAdmin.manualInstallments.uncertain')}
                </p>
            ) : null}
            {installments.data?.length === 0 ? (
                <p>{t('admin-billing.subscriptionAdmin.manualInstallments.empty')}</p>
            ) : null}
            <ul className="divide-y">
                {installments.data?.map((item) => (
                    <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                        <div>
                            <p>
                                {t(
                                    'admin-billing.subscriptionAdmin.lateManualPayment.installment',
                                    {
                                        date: item.periodStart
                                            ? formatDateWithTime({ date: item.periodStart, locale })
                                            : t(
                                                  'admin-billing.subscriptionAdmin.manualInstallments.noData'
                                              )
                                    }
                                )}
                            </p>
                            <p className="text-muted-foreground text-sm">
                                {t(STATUSES[item.status])}
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {item.status === 'AWAITING' && canRegister && !installments.isError ? (
                                <Button
                                    variant="outline"
                                    disabled={uncertain.has(item.id)}
                                    onClick={() =>
                                        setSelected({ kind: 'register', installmentId: item.id })
                                    }
                                >
                                    {t(
                                        'admin-billing.subscriptionAdmin.manualInstallments.register.title'
                                    )}
                                </Button>
                            ) : null}
                            {item.status === 'AWAITING' &&
                            canDeclare &&
                            subscriptionStatus === 'GRACE_PERIOD' &&
                            !installments.isError ? (
                                <Button
                                    variant="outline"
                                    disabled={uncertain.has(item.id)}
                                    onClick={() =>
                                        setSelected({ kind: 'declare', installmentId: item.id })
                                    }
                                >
                                    {t(
                                        'admin-billing.subscriptionAdmin.manualInstallments.declare.title'
                                    )}
                                </Button>
                            ) : null}
                        </div>
                    </li>
                ))}
            </ul>
            {selected?.kind === 'register' && canRegister ? (
                <RegisterManualPaymentDialog
                    subscriptionId={subscriptionId}
                    subject={subject}
                    installmentId={selected.installmentId}
                    onClose={close}
                />
            ) : null}
            {selected?.kind === 'declare' && canDeclare ? (
                <DeclareUnpaidDialog
                    subscriptionId={subscriptionId}
                    subject={subject}
                    installmentId={selected.installmentId}
                    onClose={close}
                />
            ) : null}
            {selected?.kind === 'unallocated' && canRegister ? (
                <UnallocatedPaymentDialog
                    subscriptionId={subscriptionId}
                    subject={subject}
                    alternative={alternative}
                    onClose={close}
                />
            ) : null}
        </section>
    );
}
