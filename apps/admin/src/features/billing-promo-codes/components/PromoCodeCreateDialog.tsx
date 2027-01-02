import type { TranslationKey } from '@repo/i18n';
import { type AdminPromoCodeCreateRequest, AdminPromoCodeCreateRequestSchema } from '@repo/schemas';
import { useState } from 'react';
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
import { useToast } from '@/components/ui/ToastProvider';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { hasFormChanges } from '@/lib/form-changes';
import { SubmitNotice, useAppForm } from '@/lib/forms';
import { adminLogger } from '@/utils/logger';
import { useCreatePromoCodeMutation } from '../hooks/usePromoCodes';
import {
    describePromoCodeDraft,
    type PromoCodeDraft,
    promoCodeRejectionLabel
} from '../promo-code-draft';
import { PromoCodeEffectFields } from './PromoCodeEffectFields';
import { PromoCodeScopeFields } from './PromoCodeScopeFields';
import { initialPromoCodeFormValues, promoCodeFormSchema } from './promo-code-form-values';

/** Two-step create dialog: review the consequences, then send the validated request. */
export function PromoCodeCreateDialog({
    open,
    onOpenChange
}: {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
}) {
    const { t, tPlural, locale } = useTranslations();
    const { addToast } = useToast();
    const mutation = useCreatePromoCodeMutation();
    const [candidate, setCandidate] = useState<AdminPromoCodeCreateRequest | null>(null);
    const [summary, setSummary] = useState<ReturnType<typeof describePromoCodeDraft> | null>(null);
    const key = (value: string) => t(value as TranslationKey);

    const { form, formProps, noticeProps, errors, clearNotice } = useAppForm({
        schema: promoCodeFormSchema,
        defaultValues: initialPromoCodeFormValues,
        fieldPath: (path) => path.replace(/^effect\./, ''),
        resetOnSuccess: false,
        onSave: (body) => {
            const draft: PromoCodeDraft = {
                ...body,
                effect:
                    body.effect.kind === 'DISCOUNT' && body.effect.discountKind === 'FIXED'
                        ? { ...body.effect, pesos: form.state.values.value }
                        : body.effect
            };
            clearConfirmationNotice();
            setCandidate(body);
            setSummary(describePromoCodeDraft({ draft, locale, t: key, tPlural }));
        }
    });

    const {
        formProps: confirmationFormProps,
        noticeProps: confirmationNoticeProps,
        isSubmitting: confirming,
        clearNotice: clearConfirmationNotice
    } = useAppForm({
        fieldPath: (path) =>
            path.replace(/^effect\./, '').replace(/^systemPurpose$/, 'referralReferee'),
        schema: z
            .object({})
            .transform((_, ctx): z.input<typeof AdminPromoCodeCreateRequestSchema> => {
                if (candidate) return candidate;
                ctx.issues.push({
                    code: 'custom',
                    input: candidate,
                    message: 'admin-billing.promoCodes.editor.form.invalid'
                });
                return z.NEVER;
            })
            .pipe(AdminPromoCodeCreateRequestSchema),
        defaultValues: {},
        onSave: async (body) => {
            await mutation.mutateAsync(body);
            addToast({
                title: key('admin-billing.promoCodes.editor.toasts.created'),
                message: key('admin-billing.promoCodes.editor.toasts.created'),
                variant: 'success'
            });
            form.reset();
            setCandidate(null);
            setSummary(null);
            onOpenChange(false);
        },
        onSaveError: ({ error }) => {
            adminLogger.error('[PromoCodeCreateDialog] Failed to create a promo code', { error });
            const reason = isApiError(error)
                ? (error.body as { error?: { reason?: unknown } } | undefined)?.error?.reason
                : undefined;
            return reason
                ? promoCodeRejectionLabel({ reason, t: key })
                : key('admin-billing.promoCodes.editor.toasts.createError');
        }
    });

    const draftErrors = noticeProps.errors ?? confirmationNoticeProps.errors;

    const close = (next: boolean) => {
        if (!next) {
            form.reset();
            setCandidate(null);
            setSummary(null);
            clearNotice();
            clearConfirmationNotice();
        }
        onOpenChange(next);
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => hasFormChanges({ form }),
        isPending: confirming || mutation.isPending,
        onOpenChange: close
    });

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent
                className="flex max-h-[90dvh] flex-col gap-0 p-0"
                data-testid="promo-code-create-dialog"
            >
                <DialogHeader className="border-b px-6 py-4">
                    <DialogTitle>
                        {key(
                            candidate
                                ? 'admin-billing.promoCodes.editor.reviewTitle'
                                : 'admin-billing.promoCodes.editor.form.title'
                        )}
                    </DialogTitle>
                    <DialogDescription>
                        {key('admin-billing.promoCodes.editor.form.description')}
                    </DialogDescription>
                </DialogHeader>
                {candidate && summary ? (
                    <form
                        {...confirmationFormProps}
                        className="flex min-h-0 flex-1 flex-col"
                    >
                        <div
                            data-testid="promo-code-dialog-body"
                            className="min-h-0 flex-1 overflow-y-auto px-6 py-4"
                        >
                            <div
                                data-testid="promo-code-confirmation"
                                className="space-y-3"
                            >
                                <p>
                                    <strong>
                                        {key('admin-billing.promoCodes.editor.columns.code')}:
                                    </strong>{' '}
                                    <span data-testid="promo-code-confirmation-code">
                                        {candidate?.code}
                                    </span>
                                </p>
                                <p>
                                    <strong>
                                        {key('admin-billing.promoCodes.editor.columns.effect')}:
                                    </strong>{' '}
                                    <span data-testid="promo-code-confirmation-effect">
                                        {summary.effect}
                                    </span>
                                </p>
                                <p>
                                    <strong>
                                        {key('admin-billing.promoCodes.editor.columns.reach')}:
                                    </strong>{' '}
                                    <span data-testid="promo-code-confirmation-reach">
                                        {summary.reach}
                                    </span>
                                </p>
                                <p>
                                    <strong>
                                        {key('admin-billing.promoCodes.editor.columns.uses')}:
                                    </strong>{' '}
                                    <span data-testid="promo-code-confirmation-uses">
                                        {summary.uses}
                                    </span>
                                </p>
                                <p>
                                    <strong>
                                        {key('admin-billing.promoCodes.editor.columns.validity')}:
                                    </strong>{' '}
                                    <span data-testid="promo-code-confirmation-validity">
                                        {summary.validity}
                                    </span>
                                </p>
                                {summary.purpose ? (
                                    <p>
                                        <strong>
                                            {key('admin-billing.promoCodes.editor.columns.purpose')}
                                            :
                                        </strong>{' '}
                                        <span data-testid="promo-code-confirmation-purpose">
                                            {summary.purpose}
                                        </span>
                                    </p>
                                ) : null}
                                <SubmitNotice {...confirmationNoticeProps} />
                            </div>
                        </div>
                        <DialogFooter
                            data-testid="promo-code-dialog-footer"
                            className="border-t px-6 py-4"
                        >
                            <Button
                                variant="outline"
                                type="button"
                                onClick={() => {
                                    setCandidate(null);
                                    setSummary(null);
                                }}
                            >
                                {key('admin-billing.promoCodes.editor.back')}
                            </Button>
                            <Button
                                type="submit"
                                disabled={confirming || mutation.isPending}
                            >
                                {key('admin-billing.promoCodes.editor.create')}
                            </Button>
                        </DialogFooter>
                    </form>
                ) : (
                    <form
                        {...formProps}
                        onSubmit={(event) => {
                            clearConfirmationNotice();
                            void formProps.onSubmit(event);
                        }}
                        className="flex min-h-0 flex-1 flex-col"
                    >
                        <div
                            data-testid="promo-code-dialog-body"
                            className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4"
                        >
                            <PromoCodeEffectFields
                                form={form}
                                errors={draftErrors ?? errors}
                                t={key}
                            />
                            <PromoCodeScopeFields
                                form={form}
                                errors={draftErrors ?? errors}
                                t={key}
                            />
                            <SubmitNotice
                                {...noticeProps}
                                errors={draftErrors}
                            />
                        </div>
                        <DialogFooter
                            data-testid="promo-code-dialog-footer"
                            className="border-t px-6 py-4"
                        >
                            <Button
                                variant="outline"
                                type="button"
                                onClick={() => handleOpenChange(false)}
                            >
                                {key('admin-billing.promoCodes.editor.cancel')}
                            </Button>
                            <Button type="submit">
                                {key('admin-billing.promoCodes.editor.review')}
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
