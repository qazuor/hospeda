/**
 * @file PartnerTypeDialog.tsx
 * @description Create / edit dialog for a partner type (HOS-2336).
 *
 * `useAppForm` holds the values and validates the built body on submit. Create validates
 * against the create schema, edit against the strict update schema, so an
 * edit cannot smuggle a slug into the PATCH (AC-3.3).
 */

import {
    type PartnerTypeAdminListItem,
    PartnerTypeCreateInputSchema,
    PartnerTypeUpdateInputSchema
} from '@repo/schemas';
import { z } from 'zod';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { I18nTextField } from '@/components/entity-form/fields/I18nTextField';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import {
    catalogFieldPath,
    checkPayload,
    type OnAppFormSaveError,
    SubmitNotice,
    useAppForm
} from '@/lib/forms';
import {
    buildPartnerTypePayload,
    type PartnerTypeFormValues,
    partnerTypesKey,
    toPartnerTypeFormValues
} from '../lib/partner-type-form';

/** Props for {@link PartnerTypeDialog}. */
export interface PartnerTypeDialogProps {
    readonly mode: 'create' | 'edit';
    /** The type being edited. Required in `edit` mode. */
    readonly row?: PartnerTypeAdminListItem;
    readonly isPending: boolean;
    /** Receives the validated request body; a rejection keeps the dialog open. */
    readonly onSubmit: (payload: Record<string, unknown>) => Promise<void>;
    /** The screen's own text for a refused save. */
    readonly onSaveError?: OnAppFormSaveError;
    readonly onOpenChange: (open: boolean) => void;
}

/** Renders a field's validation message, if any. */
function FieldError({ id, message }: { readonly id: string; readonly message?: string }) {
    if (!message) return null;
    return (
        <p
            id={id}
            className="text-destructive text-xs"
            role="alert"
        >
            {message}
        </p>
    );
}

/**
 * The partner type form dialog. Mount it only while it should be open: a fresh
 * mount is what resets the form.
 *
 * @param props - {@link PartnerTypeDialogProps}
 */
export function PartnerTypeDialog({
    mode,
    row,
    isPending,
    onSubmit,
    onSaveError,
    onOpenChange
}: PartnerTypeDialogProps) {
    const { t } = useTranslations();
    const tAny = t as (key: string, params?: Record<string, unknown>) => string;

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .object({ values: z.custom<PartnerTypeFormValues>() })
            .transform(({ values }) => buildPartnerTypePayload({ mode, values }))
            .superRefine(
                checkPayload({
                    schema:
                        mode === 'create'
                            ? PartnerTypeCreateInputSchema
                            : PartnerTypeUpdateInputSchema,
                    t: tAny
                })
            ),
        defaultValues: { values: toPartnerTypeFormValues({ row }) as PartnerTypeFormValues },
        fieldPath: catalogFieldPath,
        onSave: onSubmit,
        onSaveError
    });
    const saving = isPending || isSubmitting;

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => form.state.isDirty,
        isPending: saving,
        onOpenChange
    });

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent
                className="max-h-[90vh] overflow-y-auto"
                data-testid="partner-type-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t(
                            partnerTypesKey({
                                path: mode === 'create' ? 'dialog.createTitle' : 'dialog.editTitle'
                            })
                        )}
                    </DialogTitle>
                </DialogHeader>

                <form
                    {...formProps}
                    data-testid="partner-type-form"
                    className="space-y-4"
                >
                    <form.Field name="values">
                        {(field) => {
                            const value = field.state.value;
                            const change = (next: Partial<PartnerTypeFormValues>) =>
                                field.handleChange({ ...value, ...next });
                            return (
                                <div className="space-y-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="partner-type-slug">
                                            {t(partnerTypesKey({ path: 'dialog.slugLabel' }))}{' '}
                                            <span className="text-destructive">*</span>
                                        </Label>
                                        <Input
                                            id="partner-type-slug"
                                            data-testid="partner-type-slug"
                                            name="slug"
                                            aria-describedby={
                                                errors.slug ? 'partner-type-slug-error' : undefined
                                            }
                                            value={value.slug}
                                            disabled={saving || mode === 'edit'}
                                            onChange={(e) => change({ slug: e.target.value })}
                                            aria-invalid={Boolean(errors.slug)}
                                            placeholder="media"
                                        />
                                        <p className="text-muted-foreground text-xs">
                                            {t(partnerTypesKey({ path: 'dialog.slugHint' }))}
                                        </p>
                                        <FieldError
                                            id="partner-type-slug-error"
                                            message={errors.slug}
                                        />
                                    </div>

                                    <I18nTextField
                                        name="nameI18n"
                                        config={{
                                            id: 'nameI18n',
                                            type: FieldTypeEnum.I18N_TEXT,
                                            label: t(partnerTypesKey({ path: 'dialog.nameLabel' }))
                                        }}
                                        value={value.nameI18n}
                                        onChange={(nameI18n) => change({ nameI18n })}
                                        required
                                        disabled={saving}
                                        hasError={Boolean(errors['nameI18n.es'] || errors.nameI18n)}
                                        localeErrors={{
                                            es: errors['nameI18n.es'] ?? errors.nameI18n,
                                            en: errors['nameI18n.en'],
                                            pt: errors['nameI18n.pt']
                                        }}
                                    />

                                    <div className="space-y-1.5">
                                        <Label htmlFor="partner-type-weight">
                                            {t(partnerTypesKey({ path: 'dialog.weightLabel' }))}
                                        </Label>
                                        <Input
                                            id="partner-type-weight"
                                            data-testid="partner-type-weight"
                                            name="displayWeight"
                                            aria-describedby={
                                                errors.displayWeight
                                                    ? 'partner-type-weight-error'
                                                    : undefined
                                            }
                                            type="number"
                                            min={1}
                                            max={1000}
                                            value={value.displayWeight}
                                            disabled={saving}
                                            onChange={(e) =>
                                                change({ displayWeight: e.target.value })
                                            }
                                            aria-invalid={Boolean(errors.displayWeight)}
                                        />
                                        <p className="text-muted-foreground text-xs">
                                            {t(partnerTypesKey({ path: 'dialog.weightHint' }))}
                                        </p>
                                        <FieldError
                                            id="partner-type-weight-error"
                                            message={errors.displayWeight}
                                        />
                                    </div>

                                    <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                                        <div className="space-y-0.5">
                                            <Label htmlFor="partner-type-active">
                                                {t(partnerTypesKey({ path: 'dialog.activeLabel' }))}
                                            </Label>
                                            <p className="text-muted-foreground text-xs">
                                                {t(partnerTypesKey({ path: 'dialog.activeHint' }))}
                                            </p>
                                        </div>
                                        <Switch
                                            id="partner-type-active"
                                            data-testid="partner-type-active"
                                            name="lifecycleState"
                                            aria-invalid={Boolean(errors.lifecycleState)}
                                            aria-describedby={
                                                errors.lifecycleState
                                                    ? 'partner-type-active-error'
                                                    : undefined
                                            }
                                            checked={value.active}
                                            disabled={saving}
                                            onCheckedChange={(active) => change({ active })}
                                        />
                                    </div>
                                    <FieldError
                                        id="partner-type-active-error"
                                        message={errors.lifecycleState}
                                    />
                                </div>
                            );
                        }}
                    </form.Field>

                    <SubmitNotice {...noticeProps} />
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={saving}
                            onClick={() => handleOpenChange(false)}
                        >
                            {t(partnerTypesKey({ path: 'actions.cancel' }))}
                        </Button>
                        <Button
                            type="submit"
                            disabled={saving}
                            data-testid="partner-type-save"
                        >
                            {t(partnerTypesKey({ path: 'actions.save' }))}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
