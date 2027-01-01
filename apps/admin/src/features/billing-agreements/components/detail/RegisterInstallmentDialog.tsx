import {
    type AdminAgreementDetailResponse,
    ManualPaymentRegistrationBodySchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreementInstallments } from '../../hooks/useAgreementInstallments';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementAmount, formatAgreementDay } from '../../lib/agreement-format';

/** Preview and confirmation stay bound to the same payer and installment. */
export function RegisterInstallmentDialog({
    subscriptionId,
    installment
}: {
    readonly subscriptionId: string;
    readonly installment: NonNullable<AdminAgreementDetailResponse['openInstallment']>;
}) {
    const { t, locale } = useTranslations();
    const { preview, register } = useAgreementInstallments({
        subscriptionId,
        manualPaymentId: installment.manualPaymentId
    });
    const [open, setOpen] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const sending = useRef(false);
    const busy = preview.isPending || register.isPending;
    const form = useForm({
        defaultValues: { proofRef: '' },
        onSubmit: async ({ value }) => {
            if (!preview.data || preview.isError || sending.current) return;
            const parsed = ManualPaymentRegistrationBodySchema.safeParse({
                proofRef: value.proofRef.trim() || undefined
            });
            setInvalid(!parsed.success);
            if (!parsed.success) return;
            sending.current = true;
            try {
                await register.mutateAsync(parsed.data);
                setOpen(false);
            } catch {
                /* The mutation error is rendered inline. */
            } finally {
                sending.current = false;
            }
        }
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => !busy && form.state.isDirty,
        onOpenChange: (next) => {
            if (!busy && !sending.current) setOpen(next);
        }
    });
    const error = register.error ?? preview.error;
    return (
        <>
            <Button
                disabled={busy}
                onClick={() => {
                    register.reset();
                    preview.reset();
                    form.reset();
                    setInvalid(false);
                    setOpen(true);
                    preview.mutate();
                }}
            >
                {t('admin-billing.agreements.payments.register')}
            </Button>
            {register.data && (
                <p role="status">{t('admin-billing.agreements.payments.registered')}</p>
            )}
            <Dialog
                open={open}
                onOpenChange={handleOpenChange}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('admin-billing.agreements.payments.register')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-billing.agreements.payments.confirmation')}
                        </DialogDescription>
                    </DialogHeader>
                    <p>{formatAgreementAmount({ amountMinor: installment.amountMinor })}</p>
                    {preview.isPending && (
                        <p role="status">{t('admin-billing.agreements.payments.previewLoading')}</p>
                    )}
                    {error != null && <p role="alert">{agreementErrorMessage({ error, t })}</p>}
                    {preview.isError && (
                        <Button
                            disabled={busy}
                            onClick={() => preview.mutate()}
                        >
                            {t('admin-billing.agreements.settings.retry')}
                        </Button>
                    )}
                    {preview.data && (
                        <div className="space-y-2">
                            <p>
                                {t('admin-billing.agreements.payments.period', {
                                    start: formatAgreementDay({
                                        date: preview.data.periodStart,
                                        locale
                                    }),
                                    end: formatAgreementDay({
                                        date:
                                            preview.data.agreement?.periodEnd ??
                                            preview.data.nextChargeAt,
                                        locale
                                    })
                                })}
                            </p>
                            <p>
                                {t(
                                    installment.first
                                        ? 'admin-billing.agreements.payments.firstEffect'
                                        : 'admin-billing.agreements.payments.recurringEffect'
                                )}
                            </p>
                            {preview.data.agreement?.lines.map((line) => (
                                <p key={line.vertical}>{line.planName}</p>
                            ))}
                        </div>
                    )}
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!busy) void form.handleSubmit();
                        }}
                    >
                        <form.Field name="proofRef">
                            {(field) => (
                                <label
                                    htmlFor="agreement-payment-proof"
                                    className="block space-y-2"
                                >
                                    {t('admin-billing.agreements.payments.proof')}
                                    <Input
                                        id="agreement-payment-proof"
                                        value={field.state.value}
                                        disabled={busy}
                                        maxLength={500}
                                        aria-invalid={invalid}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                </label>
                            )}
                        </form.Field>
                        {invalid && (
                            <p role="alert">
                                {t('admin-billing.agreements.payments.invalidProof')}
                            </p>
                        )}
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => handleOpenChange(false)}
                            >
                                {t('admin-billing.agreements.link.cancel')}
                            </Button>
                            <Button
                                type="submit"
                                disabled={busy || !preview.data || preview.isError}
                            >
                                {t(
                                    register.isPending
                                        ? 'admin-billing.agreements.settings.saving'
                                        : 'admin-billing.agreements.payments.confirm'
                                )}
                            </Button>
                        </DialogFooter>
                    </form>
                    {confirmDialog}
                </DialogContent>
            </Dialog>
        </>
    );
}
