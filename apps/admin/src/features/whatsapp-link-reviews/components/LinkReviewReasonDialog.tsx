/**
 * @file LinkReviewReasonDialog.tsx
 * Dialog of the two resolutions of a WhatsApp link review (revoke and reject),
 * both of which need a mandatory reason. A TanStack Form holds the reason; the
 * shared `WhatsAppLinkReviewResolveInputSchema` runs through `safeParse` inside
 * the submit handler and its `zodError.*` message is shown translated.
 */

import { resolveValidationMessage } from '@repo/i18n';
import { WhatsAppLinkReviewResolveInputSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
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
import { useTranslations } from '@/hooks/use-translations';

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
    readonly isPending?: boolean;
    /** Server error to show under the field. */
    readonly error?: string | null;
    /** Called with the validated reason; rejecting keeps the dialog open. */
    readonly onSubmit: (input: { readonly reason: string }) => Promise<void> | void;
}

/**
 * Renders the reason dialog. The dialog is mounted only while open, so every
 * opening starts empty.
 *
 * @param props - See {@link LinkReviewReasonDialogProps}.
 */
export function LinkReviewReasonDialog(props: LinkReviewReasonDialogProps) {
    return props.open ? <OpenReasonDialog {...props} /> : null;
}

function OpenReasonDialog({
    open,
    title,
    description,
    reasonLabel,
    confirmLabel,
    cancelLabel,
    destructive = false,
    isPending = false,
    error,
    onOpenChange,
    onSubmit
}: LinkReviewReasonDialogProps) {
    const { t } = useTranslations();
    const [invalid, setInvalid] = useState<string | null>(null);
    const form = useForm({
        defaultValues: { reason: '' },
        onSubmit: async ({ value }) => {
            const parsed = WhatsAppLinkReviewResolveInputSchema.safeParse({ reason: value.reason });
            if (!parsed.success) {
                const key = parsed.error.issues[0]?.message ?? '';
                setInvalid(
                    resolveValidationMessage({
                        key,
                        t: t as (key: string, params?: Record<string, unknown>) => string
                    })
                );
                return;
            }
            setInvalid(null);
            await onSubmit({ reason: parsed.data.reason });
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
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
                    onSubmit={(event) => {
                        event.preventDefault();
                        form.handleSubmit();
                    }}
                >
                    <form.Field name="reason">
                        {(field) => (
                            <>
                                <Label htmlFor={field.name}>{reasonLabel}</Label>
                                <Textarea
                                    id={field.name}
                                    name={field.name}
                                    value={field.state.value}
                                    onBlur={field.handleBlur}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                    rows={4}
                                />
                            </>
                        )}
                    </form.Field>
                    {invalid && (
                        <p
                            role="alert"
                            className="text-destructive text-sm"
                        >
                            {invalid}
                        </p>
                    )}
                    {error && (
                        <p
                            role="alert"
                            className="text-destructive text-sm"
                        >
                            {error}
                        </p>
                    )}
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
                            disabled={isPending}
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
