/**
 * @file LinkReviewReasonDialog.tsx
 * Dialog of the two resolutions of a WhatsApp link review (revoke and reject),
 * both of which need a mandatory reason validated by the shared schema.
 */

import { WhatsAppLinkReviewResolveInputSchema } from '@repo/schemas';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { type OnAppFormSaveError, SubmitNotice, useAppForm } from '@/lib/forms';

/** Props for {@link LinkReviewReasonDialog}. */
export interface LinkReviewReasonDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly title: string;
    /** What the action does and who it affects. */
    readonly description: string;
    readonly reasonLabel: string;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    /** Destructive styling for the confirm button (revoke). */
    readonly destructive?: boolean;
    readonly onSaveError?: OnAppFormSaveError;
    /** Called with the validated reason; rejecting keeps the dialog open. */
    readonly onSubmit: (input: { readonly reason: string }) => Promise<void> | void;
}

/**
 * Renders the reason dialog. The dialog is mounted only while open, so every
 * opening starts empty.
 *
 * @param props - See {@link LinkReviewReasonDialogProps}.
 */
export function LinkReviewReasonDialog({ onSubmit, ...props }: LinkReviewReasonDialogProps) {
    return props.open ? (
        <OpenReasonDialog
            {...props}
            onSubmit={onSubmit}
        />
    ) : null;
}

function OpenReasonDialog({
    open,
    title,
    description,
    reasonLabel,
    confirmLabel,
    cancelLabel,
    destructive = false,
    onSaveError,
    onOpenChange,
    onSubmit
}: LinkReviewReasonDialogProps) {
    const reasonId = useId();
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: WhatsAppLinkReviewResolveInputSchema,
        defaultValues: { reason: '' },
        onSave: onSubmit,
        onSaveError
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        isPending: isSubmitting,
        onOpenChange
    });

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <form
                    className="space-y-3"
                    {...formProps}
                >
                    <SubmitNotice {...noticeProps} />
                    <form.Field name="reason">
                        {(field) => (
                            <>
                                <Label htmlFor={reasonId}>{reasonLabel}</Label>
                                <Textarea
                                    id={reasonId}
                                    name={field.name}
                                    value={field.state.value}
                                    onBlur={field.handleBlur}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                    rows={4}
                                    aria-invalid={Boolean(errors.reason)}
                                    aria-describedby={
                                        errors.reason ? `${reasonId}-error` : undefined
                                    }
                                />
                                {errors.reason && (
                                    <p
                                        id={`${reasonId}-error`}
                                        className="text-destructive text-sm"
                                    >
                                        {errors.reason}
                                    </p>
                                )}
                            </>
                        )}
                    </form.Field>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                        >
                            {cancelLabel}
                        </Button>
                        <Button
                            type="submit"
                            variant={destructive ? 'destructive' : 'default'}
                            disabled={isSubmitting}
                        >
                            {confirmLabel}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
