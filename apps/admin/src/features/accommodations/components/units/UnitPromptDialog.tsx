import { useForm } from '@tanstack/react-form';
import { type ComponentProps, useState } from 'react';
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
import { Label } from '@/components/ui/label';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { hasFormChanges } from '@/lib/form-changes';
import { describeUnitError } from '../../utils/unit-errors';

/** Props of {@link UnitPromptDialog}. */
export interface UnitPromptDialogProps {
    readonly title: string;
    readonly description: string;
    readonly label: string;
    readonly initialValue: string;
    readonly inputMode?: ComponentProps<'input'>['inputMode'];
    readonly onOpenChange: (open: boolean) => void;
    /** What is wrong with the text, before sending anything. `null` when it can be saved. */
    readonly validate: (text: string) => string | null;
    /** Saves the text. The dialog tells why it failed. */
    readonly onSave: (text: string) => Promise<void>;
}

/** Asks for the one value a change to the units needs: a name or an amount (HOS-55). */
export function UnitPromptDialog({
    title,
    description,
    label,
    initialValue,
    inputMode,
    onOpenChange,
    validate,
    onSave
}: UnitPromptDialogProps) {
    const { t } = useTranslations();
    const [error, setError] = useState<string | null>(null);
    const form = useForm({
        defaultValues: { text: initialValue },
        onSubmit: async ({ value }) => {
            const problem = validate(value.text);
            setError(problem);
            if (problem !== null) return;
            try {
                await onSave(value.text);
                onOpenChange(false);
            } catch (reason) {
                const { message, fieldErrors } = describeUnitError({ error: reason, t });
                setError(Object.values(fieldErrors)[0] ?? message);
            }
        }
    });
    const { handleOpenChange: closeUnlessDirty, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => hasFormChanges({ form }),
        onOpenChange
    });
    /** What is being saved cannot be taken back: the dialog waits to tell how it ended. */
    const handleOpenChange = (open: boolean): void => {
        if (!form.state.isSubmitting) closeUnlessDirty(open);
    };

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <form
                    noValidate
                    className="space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void form.handleSubmit();
                    }}
                >
                    <form.Field name="text">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="unit-prompt">{label}</Label>
                                <Input
                                    id="unit-prompt"
                                    autoComplete="off"
                                    inputMode={inputMode}
                                    value={field.state.value}
                                    aria-invalid={error !== null}
                                    aria-describedby={error ? 'unit-prompt-error' : undefined}
                                    onChange={({ target }) => field.handleChange(target.value)}
                                />
                                {error ? (
                                    <p
                                        id="unit-prompt-error"
                                        role="alert"
                                        className="text-destructive text-sm"
                                    >
                                        {error}
                                    </p>
                                ) : null}
                            </div>
                        )}
                    </form.Field>
                    <DialogFooter>
                        <form.Subscribe selector={(state) => state.isSubmitting}>
                            {(isSaving) => (
                                <>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={isSaving}
                                        onClick={() => handleOpenChange(false)}
                                    >
                                        {t('admin-pages.accommodations.units.form.cancel')}
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSaving}
                                    >
                                        {t(
                                            `admin-pages.accommodations.units.form.${isSaving ? 'saving' : 'save'}`
                                        )}
                                    </Button>
                                </>
                            )}
                        </form.Subscribe>
                    </DialogFooter>
                </form>
                {confirmDialog}
            </DialogContent>
        </Dialog>
    );
}
