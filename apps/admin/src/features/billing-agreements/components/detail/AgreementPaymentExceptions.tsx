import { type AdminAgreementDetailResponse, PermissionEnum } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { DeclareUnpaidDialog } from '@/features/billing-subscriptions/components/DeclareUnpaidDialog';
import { LateManualPaymentSection } from '@/features/billing-subscriptions/components/LateManualPaymentSection';
import { UnallocatedPaymentDialog } from '@/features/billing-subscriptions/components/UnallocatedPaymentDialog';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { useAgreementPaymentExceptions } from '../../hooks/useAgreementPaymentExceptions';

/** Reuses the single-submit payment dialogs, retaining targets and uncertain writes across rereads. */
export function AgreementPaymentExceptions({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t } = useTranslations();
    const permissions = useUserPermissions();
    const { target, setTarget, uncertain, close } = useAgreementPaymentExceptions();
    const unpaid = permissions.includes(PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID);
    const register = permissions.includes(PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT);
    const inspect = permissions.includes(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const payer = detail.payer;
    const installment = detail.openInstallment;
    return (
        <section className="space-y-3">
            {!unpaid && (
                <p>
                    {t('admin-billing.agreements.missingPermission', {
                        permission: t('admin-billing.agreements.payments.unpaidPermission')
                    })}
                </p>
            )}
            {unpaid && payer?.status === 'GRACE_PERIOD' && installment && (
                <Button
                    variant="destructive"
                    disabled={uncertain.has(installment.manualPaymentId)}
                    onClick={() =>
                        setTarget({
                            action: 'unpaid',
                            subscriptionId: payer.subscriptionId,
                            installmentId: installment.manualPaymentId
                        })
                    }
                >
                    {t('admin-billing.agreements.payments.declareUnpaid')}
                </Button>
            )}
            {register && payer && (
                <>
                    <Button
                        disabled={uncertain.has('unallocated')}
                        onClick={() =>
                            setTarget({
                                action: 'unallocated',
                                subscriptionId: payer.subscriptionId
                            })
                        }
                    >
                        {t('admin-billing.agreements.payments.unallocated')}
                    </Button>
                    {!inspect && (
                        <p>
                            {t('admin-billing.agreements.missingPermission', {
                                permission: t('admin-billing.agreements.payments.inspectPermission')
                            })}
                        </p>
                    )}
                    {inspect && (
                        <LateManualPaymentSection
                            subscriptionId={payer.subscriptionId}
                            paymentMethod="MANUAL"
                            agreement
                        />
                    )}
                </>
            )}
            {uncertain.size > 0 && (
                <p role="alert">
                    {t('admin-billing.subscriptionAdmin.manualInstallments.uncertain')}
                </p>
            )}
            {target?.action === 'unpaid' && (
                <DeclareUnpaidDialog
                    subscriptionId={target.subscriptionId}
                    installmentId={target.installmentId}
                    agreement
                    onClose={close}
                />
            )}
            {target?.action === 'unallocated' && (
                <UnallocatedPaymentDialog
                    subscriptionId={target.subscriptionId}
                    agreement
                    onClose={close}
                />
            )}
        </section>
    );
}
