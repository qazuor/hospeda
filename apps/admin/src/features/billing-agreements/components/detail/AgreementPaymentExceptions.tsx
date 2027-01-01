import { type AdminAgreementDetailResponse, PermissionEnum } from '@repo/schemas';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { LateManualPaymentSection } from '@/features/billing-subscriptions/components/LateManualPaymentSection';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import {
    type PaymentExceptionTarget,
    useAgreementPaymentExceptionMutation,
    useAgreementPaymentExceptionPreview
} from '../../hooks/useAgreementPaymentExceptions';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementDay } from '../../lib/agreement-format';

/** Money permissions are independent; every exception previews and confirms on the payer. */
export function AgreementPaymentExceptions({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t, locale } = useTranslations();
    const permissions = useUserPermissions();
    const [target, setTarget] = useState<PaymentExceptionTarget | null>(null);
    const preview = useAgreementPaymentExceptionPreview({ target });
    const confirm = useAgreementPaymentExceptionMutation();
    const sending = useRef(false);
    const manage = permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS);
    const unpaid = manage && permissions.includes(PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID);
    const register = manage && permissions.includes(PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT);
    const inspect = permissions.includes(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const payer = detail.payer;
    const installment = detail.openInstallment;
    function open(selected: PaymentExceptionTarget) {
        confirm.reset();
        setTarget(selected);
    }
    async function submit() {
        if (
            !target ||
            sending.current ||
            !preview.data ||
            preview.isError ||
            preview.isFetching ||
            confirm.isSuccess
        )
            return;
        sending.current = true;
        try {
            await confirm.mutateAsync(target);
        } catch {
            /* The reason is rendered inline. */
        } finally {
            sending.current = false;
        }
    }
    return (
        <section className="space-y-3">
            {!unpaid && (
                <p>
                    {t('admin-billing.agreements.missingPermission', {
                        permission: t('admin-billing.agreements.payments.unpaidPermission')
                    })}
                </p>
            )}
            {unpaid && payer && installment && (
                <Button
                    variant="destructive"
                    onClick={() =>
                        open({
                            action: 'unpaid',
                            subscriptionId: payer.subscriptionId,
                            manualPaymentId: installment.manualPaymentId
                        })
                    }
                >
                    {t('admin-billing.agreements.payments.declareUnpaid')}
                </Button>
            )}
            {register && payer && (
                <>
                    <Button
                        onClick={() =>
                            open({ action: 'unallocated', subscriptionId: payer.subscriptionId })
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
            <Dialog
                open={target !== null}
                onOpenChange={(next) => {
                    if (!next && !sending.current) setTarget(null);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {t(
                                target?.action === 'unpaid'
                                    ? 'admin-billing.agreements.payments.declareUnpaid'
                                    : 'admin-billing.agreements.payments.unallocated'
                            )}
                        </DialogTitle>
                        <DialogDescription>
                            {t(
                                target?.action === 'unpaid'
                                    ? 'admin-billing.agreements.payments.unpaidWarning'
                                    : 'admin-billing.agreements.payments.unallocatedWarning'
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    {confirm.isSuccess ? (
                        <p role="status">{t('admin-billing.agreements.payments.exceptionSaved')}</p>
                    ) : (
                        <>
                            {preview.isPending && (
                                <p role="status">{t('admin-billing.agreements.detail.loading')}</p>
                            )}
                            {preview.data && (
                                <p>
                                    {t('admin-billing.agreements.payments.periodStart', {
                                        date: formatAgreementDay({
                                            date: preview.data.periodStart,
                                            locale
                                        })
                                    })}
                                </p>
                            )}
                            {preview.data && 'mark' in preview.data && (
                                <p>
                                    {t(
                                        preview.data.mark === 'COBRO_DUPLICADO'
                                            ? 'admin-billing.agreements.payments.duplicateMark'
                                            : 'admin-billing.agreements.payments.afterEndMark'
                                    )}
                                </p>
                            )}
                            {(confirm.error || preview.error) && (
                                <p role="alert">
                                    {agreementErrorMessage({
                                        error: confirm.error ?? preview.error,
                                        t
                                    })}
                                </p>
                            )}
                            <Button
                                disabled={
                                    !preview.data ||
                                    preview.isError ||
                                    preview.isFetching ||
                                    confirm.isPending
                                }
                                onClick={() => void submit()}
                            >
                                {t(
                                    confirm.isPending
                                        ? 'admin-billing.agreements.settings.saving'
                                        : 'admin-billing.agreements.link.confirm'
                                )}
                            </Button>
                        </>
                    )}
                    <Button
                        variant="outline"
                        disabled={confirm.isPending}
                        onClick={() => setTarget(null)}
                    >
                        {t('admin-billing.agreements.link.cancel')}
                    </Button>
                </DialogContent>
            </Dialog>
        </section>
    );
}
