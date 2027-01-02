/**
 * @file HostTradeCategoryGroupDialog.tsx
 * @description Create / edit dialog for a provider trade category group
 * (HOS-919 T-043).
 *
 * `useAppForm` holds the values and validates the built body on submit. Create validates
 * against the create schema, edit against the strict update schema, so an edit
 * cannot smuggle a slug into the PATCH.
 */

import {
    type HostTradeCategoryGroupAdmin,
    HostTradeCategoryGroupCreateInputSchema,
    HostTradeCategoryGroupUpdateInputSchema
} from '@repo/schemas';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import {
    catalogFieldPath,
    checkPayload,
    type OnAppFormSaveError,
    SubmitNotice,
    useAppForm
} from '@/lib/forms';
import { buildGroupPayload, toBasicValues } from '../lib/catalog-form';
import { catalogKey } from '../lib/i18n-keys';
import { CatalogBasicFields, type CatalogBasicValues } from './CatalogBasicFields';

/** Props for {@link HostTradeCategoryGroupDialog}. */
export interface HostTradeCategoryGroupDialogProps {
    readonly mode: 'create' | 'edit';
    /** The group being edited. Required in `edit` mode. */
    readonly row?: HostTradeCategoryGroupAdmin;
    readonly isPending: boolean;
    /** Receives the validated request body; a rejection keeps the dialog open. */
    readonly onSubmit: (payload: Record<string, unknown>) => Promise<void>;
    /** The screen's own text for a refused save. */
    readonly onSaveError?: OnAppFormSaveError;
    readonly onOpenChange: (open: boolean) => void;
}

/**
 * The group form dialog. Mount it only while it should be open: a fresh mount
 * is what resets the form, so no effect has to chase the target row.
 *
 * @param props - {@link HostTradeCategoryGroupDialogProps}
 */
export function HostTradeCategoryGroupDialog({
    mode,
    row,
    isPending,
    onSubmit,
    onSaveError,
    onOpenChange
}: HostTradeCategoryGroupDialogProps) {
    const { t } = useTranslations();
    const tAny = t as (key: string, params?: Record<string, unknown>) => string;

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .object({ basics: z.custom<CatalogBasicValues>() })
            .transform(({ basics }) => buildGroupPayload({ mode, values: basics }))
            .superRefine(
                checkPayload({
                    schema:
                        mode === 'create'
                            ? HostTradeCategoryGroupCreateInputSchema
                            : HostTradeCategoryGroupUpdateInputSchema,
                    t: tAny
                })
            ),
        defaultValues: { basics: toBasicValues({ row }) as CatalogBasicValues },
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
                data-testid="group-dialog"
            >
                <DialogHeader>
                    <DialogTitle>
                        {t(
                            catalogKey({
                                path:
                                    mode === 'create'
                                        ? 'groups.dialog.createTitle'
                                        : 'groups.dialog.editTitle'
                            })
                        )}
                    </DialogTitle>
                </DialogHeader>

                <form
                    {...formProps}
                    data-testid="group-form"
                    className="space-y-4"
                >
                    <form.Field name="basics">
                        {(field) => (
                            <CatalogBasicFields
                                scope="groups"
                                mode={mode}
                                value={field.state.value}
                                onChange={field.handleChange}
                                errors={errors}
                                disabled={saving}
                            />
                        )}
                    </form.Field>

                    <SubmitNotice {...noticeProps} />
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={saving}
                            onClick={() => handleOpenChange(false)}
                        >
                            {t(catalogKey({ path: 'actions.cancel' }))}
                        </Button>
                        <Button
                            type="submit"
                            disabled={saving}
                            data-testid="group-save"
                        >
                            {t(catalogKey({ path: 'actions.save' }))}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
