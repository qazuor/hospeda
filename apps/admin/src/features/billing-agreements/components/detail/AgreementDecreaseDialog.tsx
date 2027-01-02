import {
    type AdminAgreementDetailResponse,
    type AdminAgreementVersion,
    AgreementVersionTermsSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useId, useRef, useState } from 'react';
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
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { parseAgreementAmount } from '../../lib/agreement-amount';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementDay } from '../../lib/agreement-format';

/** Keeps the opened version and the outcome mounted across successful and failed rereads. */
export function AgreementDecreaseDialog({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t, locale } = useTranslations();
    const amountId = useId();
    const { publish } = useAgreementMutations({ agreementId: detail.agreementId });
    const [target, setTarget] = useState<AdminAgreementVersion | null>(null);
    const [open, setOpen] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const sending = useRef(false);
    const active = detail.versions.find((version) => version.status === 'ACTIVE');
    const applying = detail.versions.some((version) => version.status === 'APPLYING');
    const manual = target?.paymentMethod === 'MANUAL';
    const installmentDue =
        detail.openInstallment !== null ||
        (detail.payer?.nextChargeAt != null && Date.parse(detail.payer.nextChargeAt) <= Date.now());
    const manualBlocked =
        manual &&
        (installmentDue || detail.payer?.status !== 'ACTIVE' || !detail.payer.nextChargeAt);
    const available = detail.status === 'ACTIVE' && active && !applying;
    const form = useForm({
        defaultValues: { amount: '' },
        onSubmit: async ({ value }) => {
            const amountMinor = parseAgreementAmount({ text: value.amount });
            if (!target || sending.current || publish.isSuccess || manualBlocked || !available)
                return;
            const parsed = AgreementVersionTermsSchema.safeParse({
                paymentMethod: target.paymentMethod,
                cycle: target.cycle,
                graceDays: target.graceDays,
                amountMinor,
                items: target.items,
                lines: target.lines.map(({ vertical, planVersionId }) => ({
                    vertical,
                    planVersionId
                }))
            });
            if (!parsed.success || amountMinor === null || amountMinor >= target.amountMinor) {
                setInvalid(true);
                return;
            }
            setInvalid(false);
            sending.current = true;
            try {
                await publish.mutateAsync(parsed.data);
            } catch {
                /* The reason is rendered inline. */
            } finally {
                sending.current = false;
            }
        }
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => !publish.isSuccess && form.state.isDirty,
        onOpenChange: (next) => {
            if (!sending.current) setOpen(next);
        }
    });
    return (
        <section>
            {available && (
                <Button
                    onClick={() => {
                        publish.reset();
                        setInvalid(false);
                        form.reset();
                        setTarget(active);
                        setOpen(true);
                    }}
                >
                    {t('admin-billing.agreements.decrease.title')}
                </Button>
            )}
            <Dialog
                open={open}
                onOpenChange={handleOpenChange}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('admin-billing.agreements.decrease.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-billing.agreements.decrease.confirmation')}
                        </DialogDescription>
                    </DialogHeader>
                    {publish.data ? (
                        <p role="status">
                            {t(
                                publish.data.applied
                                    ? 'admin-billing.agreements.decrease.applied'
                                    : 'admin-billing.agreements.decrease.pending'
                            )}
                        </p>
                    ) : (
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                void form.handleSubmit();
                            }}
                        >
                            {manual && (
                                <p>{t('admin-billing.agreements.decrease.manualDueRule')}</p>
                            )}
                            {manual && detail.payer?.nextChargeAt && !manualBlocked && (
                                <p>
                                    {t('admin-billing.agreements.decrease.effectiveOn', {
                                        date: formatAgreementDay({
                                            date: detail.payer.nextChargeAt,
                                            locale
                                        })
                                    })}
                                </p>
                            )}
                            {manualBlocked && (
                                <p role="alert">
                                    {t(
                                        installmentDue
                                            ? 'admin-billing.agreements.decrease.manualDueBlocked'
                                            : 'admin-billing.agreements.reasons.AGREEMENT_PAYER_NOT_ACTIVE'
                                    )}
                                </p>
                            )}
                            {publish.error && (
                                <p role="alert">
                                    {agreementErrorMessage({ error: publish.error, t })}
                                </p>
                            )}
                            {invalid && (
                                <p role="alert">
                                    {t('admin-billing.agreements.decrease.invalidAmount')}
                                </p>
                            )}
                            <form.Field name="amount">
                                {(field) => (
                                    <label htmlFor={amountId}>
                                        {t('admin-billing.agreements.decrease.amount')}
                                        <Input
                                            id={amountId}
                                            inputMode="numeric"
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                            disabled={publish.isPending}
                                        />
                                    </label>
                                )}
                            </form.Field>
                            <DialogFooter>
                                {!manualBlocked && (
                                    <Button
                                        type="submit"
                                        disabled={publish.isPending || !available}
                                    >
                                        {t(
                                            publish.isPending
                                                ? 'admin-billing.agreements.settings.saving'
                                                : 'admin-billing.agreements.link.confirm'
                                        )}
                                    </Button>
                                )}
                            </DialogFooter>
                        </form>
                    )}
                    <Button
                        variant="outline"
                        disabled={publish.isPending}
                        onClick={() => handleOpenChange(false)}
                    >
                        {t('admin-billing.agreements.link.cancel')}
                    </Button>
                    {confirmDialog}
                </DialogContent>
            </Dialog>
        </section>
    );
}
