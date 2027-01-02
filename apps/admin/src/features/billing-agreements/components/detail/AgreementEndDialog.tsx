import { type AdminAgreementDetailResponse, AgreementEndInputSchema } from '@repo/schemas';
import { resolveAgreementEndModes } from '@repo/service-core/services/billing/agreement/agreement-end-modes';
import { useForm } from '@tanstack/react-form';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementDay } from '../../lib/agreement-format';

const refusalSchema = z.object({
    error: z.object({
        reason: z.literal('AGREEMENT_END_MODE_NOT_AVAILABLE'),
        details: z.object({ allowedModes: z.array(AgreementEndInputSchema.shape.mode) })
    })
});

/** Uses the domain's pure matrix; a server refusal overrides a stale detail. */
export function AgreementEndDialog({ detail }: { readonly detail: AdminAgreementDetailResponse }) {
    const { t, locale } = useTranslations();
    const { end } = useAgreementMutations({ agreementId: detail.agreementId });
    const [open, setOpen] = useState(false);
    const sending = useRef(false);
    const refusal = isApiError(end.error) ? refusalSchema.safeParse(end.error.body) : undefined;
    const scheduled = detail.payer?.status === 'CANCEL_SCHEDULED';
    // Scheduling an end that is already scheduled changes nothing, so it is not offered.
    const detailModes = resolveAgreementEndModes({
        agreementStatus: detail.status,
        payerStatus: detail.payer?.status ?? null
    }).filter((mode) => mode !== 'SCHEDULED' || !scheduled);
    const modes = refusal?.success ? refusal.data.error.details.allowedModes : detailModes;
    const endsAt = end.data?.serviceEndsAt ?? (scheduled ? detail.payer?.serviceEndsAt : null);
    const form = useForm({
        defaultValues: { mode: 'SCHEDULED' as 'SCHEDULED' | 'IMMEDIATE' },
        onSubmit: async ({ value }) => {
            const parsed = AgreementEndInputSchema.safeParse(value);
            if (!parsed.success || !modes.includes(parsed.data.mode) || sending.current) return;
            sending.current = true;
            try {
                await end.mutateAsync(parsed.data);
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
        isDirty: () => !end.isPending && form.state.isDirty,
        onOpenChange: (next) => {
            if (!sending.current) setOpen(next);
        }
    });
    return (
        <section className="space-y-3">
            {detailModes.length > 0 && (
                <Button
                    variant="destructive"
                    onClick={() => {
                        end.reset();
                        form.reset({ mode: detailModes[0] ?? 'IMMEDIATE' });
                        setOpen(true);
                    }}
                >
                    {t('admin-billing.agreements.end.title')}
                </Button>
            )}
            {detail.status === 'OFFERED' && <p>{t('admin-billing.agreements.end.withdraw')}</p>}
            {endsAt && (
                <p role="status">
                    {t('admin-billing.agreements.end.endsAt', {
                        date: formatAgreementDay({ date: endsAt, locale })
                    })}
                </p>
            )}
            {scheduled && (
                <p>
                    {t('admin-billing.agreements.end.reoffer')}{' '}
                    <Link
                        className="underline"
                        to={ADMIN_ROUTES.agreements.create}
                        search={{ fromAgreement: detail.agreementId }}
                    >
                        {t('admin-billing.agreements.list.newAgreement')}
                    </Link>
                </p>
            )}
            <Dialog
                open={open}
                onOpenChange={handleOpenChange}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('admin-billing.agreements.end.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-billing.agreements.end.confirmation')}
                        </DialogDescription>
                    </DialogHeader>
                    {end.error && (
                        <p role="alert">{agreementErrorMessage({ error: end.error, t })}</p>
                    )}
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            void form.handleSubmit();
                        }}
                    >
                        <form.Field name="mode">
                            {(field) => (
                                <fieldset
                                    disabled={end.isPending}
                                    className="space-y-3"
                                >
                                    <legend>{t('admin-billing.agreements.end.mode')}</legend>
                                    {modes.map((mode) => (
                                        <label
                                            key={mode}
                                            className="flex gap-2"
                                        >
                                            <input
                                                type="radio"
                                                name="end-mode"
                                                value={mode}
                                                checked={field.state.value === mode}
                                                onChange={() => field.handleChange(mode)}
                                            />
                                            {t(`admin-billing.agreements.end.${mode}`)}
                                        </label>
                                    ))}
                                    {modes.includes(field.state.value) && (
                                        <p>
                                            {t(
                                                field.state.value === 'IMMEDIATE'
                                                    ? 'admin-billing.agreements.end.immediateWarning'
                                                    : 'admin-billing.agreements.end.scheduledWarning'
                                            )}
                                        </p>
                                    )}
                                    {field.state.value === 'SCHEDULED' &&
                                        modes.includes('SCHEDULED') &&
                                        detail.payer?.endsIfScheduledAt && (
                                            <p>
                                                {t('admin-billing.agreements.end.endsAt', {
                                                    date: formatAgreementDay({
                                                        date: detail.payer.endsIfScheduledAt,
                                                        locale
                                                    })
                                                })}
                                            </p>
                                        )}
                                </fieldset>
                            )}
                        </form.Field>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={end.isPending}
                                onClick={() => handleOpenChange(false)}
                            >
                                {t('admin-billing.agreements.link.cancel')}
                            </Button>
                            <form.Subscribe selector={(state) => state.values.mode}>
                                {(mode) => (
                                    <Button
                                        type="submit"
                                        variant="destructive"
                                        disabled={end.isPending || !modes.includes(mode)}
                                    >
                                        {t(
                                            end.isPending
                                                ? 'admin-billing.agreements.settings.saving'
                                                : 'admin-billing.agreements.link.confirm'
                                        )}
                                    </Button>
                                )}
                            </form.Subscribe>
                        </DialogFooter>
                    </form>
                    {confirmDialog}
                </DialogContent>
            </Dialog>
        </section>
    );
}
