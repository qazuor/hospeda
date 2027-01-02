import type { TranslationKey } from '@repo/i18n';
import {
    type AdminPartnerApplicationPanelItem,
    PartnerApplicationApproveSchema,
    PartnerApplicationCancelWaitSchema,
    PartnerApplicationRejectSchema
} from '@repo/schemas';
import { z } from 'zod';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { usePartnerTypeOptions } from '@/hooks/use-partner-types';
import { useTranslations } from '@/hooks/use-translations';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import type { usePartnerApplicationActions } from '../hooks/usePartnerApplicationActions';

type Action = 'approve' | 'reject' | 'cancelWait';
type Mutations = ReturnType<typeof usePartnerApplicationActions>;

/** Confirms a partner application action and reports API failures in the dialog. */
export function PartnerApplicationActionDialog({
    item,
    action,
    onClose,
    actions
}: {
    readonly item: AdminPartnerApplicationPanelItem;
    readonly action: Action;
    readonly onClose: () => void;
    readonly actions: Mutations;
}) {
    const { t } = useTranslations();
    const pending = actions[action].isPending;
    // HOS-2336 AC-2.4: the approval picks an ACTIVE catalog type and sends its id.
    const typeOptions = usePartnerTypeOptions();
    const fields = z.object({
        reason: z.string().trim(),
        name: z.string().trim(),
        typeId: z.string()
    });
    const schema =
        action === 'approve'
            ? fields
                  .transform(({ typeId, ...values }) => ({
                      ...values,
                      typeId: typeId || (typeOptions.options[0]?.value ?? '')
                  }))
                  .pipe(PartnerApplicationApproveSchema)
                  .transform((body) => ({ action: 'approve' as const, body }))
            : fields
                  .transform(({ reason }) => ({ reason }))
                  .pipe(
                      action === 'reject'
                          ? PartnerApplicationRejectSchema
                          : PartnerApplicationCancelWaitSchema
                  )
                  .transform((body) => ({ action, body }));
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm<
        z.input<typeof fields>,
        z.output<typeof schema>
    >({
        schema,
        // `typeId` starts empty: the select shows the first catalog option (lowest
        // weight) until the operator picks one, and submit falls back to it.
        defaultValues: {
            reason: '',
            name: '',
            typeId: ''
        },
        onSave: async (value) => {
            if (value.action === 'approve')
                await actions.approve.mutateAsync({
                    id: item.id,
                    ...value.body
                });
            else if (action === 'reject')
                await actions.reject.mutateAsync({
                    id: item.id,
                    reason: value.body.reason
                });
            else
                await actions.cancelWait.mutateAsync({
                    id: item.id,
                    reason: value.body.reason
                });
            onClose();
        },
        onSaveError: () => t('admin-entities.partnerApplicationPanel.errors.action')
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => form.state.isDirty,
        isPending: pending || isSubmitting,
        onOpenChange: (open) => {
            if (!open) onClose();
        }
    });
    const busy = pending || isSubmitting;
    const key = `dialogs.${action}` as const;
    return (
        <AlertDialog
            open
            onOpenChange={(open) => {
                if (!busy) handleOpenChange(open);
            }}
        >
            <AlertDialogContent data-testid="partner-application-action-dialog">
                <form
                    {...formProps}
                    className="space-y-4"
                >
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t(
                                `admin-entities.partnerApplicationPanel.${key}.title` as TranslationKey
                            )}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {[item.partner?.name, item.email].filter(Boolean).join(' · ')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {action === 'approve' && (
                        <>
                            <Label htmlFor="partner-name">
                                {t('admin-entities.partnerApplicationPanel.dialogs.partnerName')}
                            </Label>
                            <form.Field name="name">
                                {(field) => (
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <Input
                                                {...props}
                                                id="partner-name"
                                                value={field.state.value}
                                                onChange={(event) =>
                                                    field.handleChange(event.target.value)
                                                }
                                            />
                                        )}
                                    </FieldNotice>
                                )}
                            </form.Field>
                            <Label htmlFor="partner-type">
                                {t('admin-entities.partnerApplicationPanel.dialogs.partnerType')}
                            </Label>
                            <form.Field name="typeId">
                                {(field) => (
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <select
                                                {...props}
                                                id="partner-type"
                                                className="w-full rounded-md border px-3 py-2"
                                                value={
                                                    field.state.value ||
                                                    (typeOptions.options[0]?.value ?? '')
                                                }
                                                disabled={typeOptions.isLoading}
                                                onChange={(event) =>
                                                    field.handleChange(event.target.value)
                                                }
                                            >
                                                {typeOptions.options.map((option) => (
                                                    <option
                                                        key={option.value}
                                                        value={option.value}
                                                    >
                                                        {option.label}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </FieldNotice>
                                )}
                            </form.Field>
                        </>
                    )}
                    <Label htmlFor="application-reason">
                        {t('admin-entities.partnerApplicationPanel.dialogs.reason')}
                    </Label>
                    <form.Field name="reason">
                        {(field) => (
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <Textarea
                                        {...props}
                                        id="application-reason"
                                        value={field.state.value}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                )}
                            </FieldNotice>
                        )}
                    </form.Field>
                    <SubmitNotice {...noticeProps} />
                    <AlertDialogFooter>
                        <AlertDialogCancel
                            type="button"
                            disabled={busy}
                        >
                            {t('admin-entities.partnerApplicationPanel.dialogs.cancel')}
                        </AlertDialogCancel>
                        <Button
                            type="submit"
                            disabled={busy || (action === 'approve' && typeOptions.isLoading)}
                        >
                            {t(
                                `admin-entities.partnerApplicationPanel.${key}.confirm` as TranslationKey
                            )}
                        </Button>
                    </AlertDialogFooter>
                </form>
            </AlertDialogContent>
            {confirmDialog}
        </AlertDialog>
    );
}
