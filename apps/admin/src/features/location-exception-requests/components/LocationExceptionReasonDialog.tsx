/**
 * @file LocationExceptionReasonDialog.tsx
 * One dialog for every location-exception action that carries a reason
 * (approve, reject, revoke, grant). A TanStack Form holds the reason; the
 * schema from `@repo/schemas` validates before saving. A required reason is
 * refused when it is not 10..500 characters; an
 * optional one (revoke) is sent only when typed, and then must be 10..500.
 */

import type { TranslationKey } from '@repo/i18n';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { FieldNotice, type OnAppFormSaveError, SubmitNotice, useAppForm } from '@/lib/forms';

/** Structural subset of a Zod schema the dialog needs. */
interface ReasonSchema {
    safeParse(input: unknown): {
        readonly success: boolean;
        readonly data?: { readonly reason?: string };
    };
}

/** Props for {@link LocationExceptionReasonDialog}. */
export interface LocationExceptionReasonDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly title: string;
    readonly description: string;
    readonly reasonLabel: string;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    /** Shown when the reason fails the schema. */
    readonly invalidMessageKey: TranslationKey;
    /** Schema of the body: `{ reason }`, required or optional. */
    readonly schema: ReasonSchema;
    /** Reason the textarea starts with (approve preloads the owner's). */
    readonly initialReason?: string;
    /** When true an empty reason is valid and submits `undefined`. */
    readonly optional?: boolean;
    readonly isPending?: boolean;
    /** Translate a refusal, or handle a conflict outside the dialog. */
    readonly onSaveError?: OnAppFormSaveError;
    /** Called with the validated reason; reject by throwing/rejecting keeps it open. */
    readonly onSubmit: (input: { readonly reason: string | undefined }) => Promise<void> | void;
}

/**
 * Renders the reason dialog. The dialog is mounted only while open so every
 * opening starts from `initialReason`.
 *
 * @param props - See {@link LocationExceptionReasonDialogProps}.
 */
export function LocationExceptionReasonDialog({
    onSubmit,
    ...props
}: LocationExceptionReasonDialogProps) {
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
    invalidMessageKey,
    schema,
    initialReason = '',
    optional = false,
    isPending = false,
    onSaveError,
    onOpenChange,
    onSubmit
}: LocationExceptionReasonDialogProps) {
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z.object({
            reason: z
                .string()
                .trim()
                .transform((reason, ctx) => {
                    if (optional && !reason) return undefined;
                    const parsed = schema.safeParse({ reason });
                    if (parsed.success) return parsed.data?.reason ?? reason;
                    ctx.issues.push({ code: 'custom', input: reason, message: invalidMessageKey });
                    return z.NEVER;
                })
        }),
        defaultValues: { reason: initialReason },
        onSave: onSubmit,
        onSaveError
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        isPending: isPending || isSubmitting,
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
                    <form.Field name="reason">
                        {(field) => (
                            <>
                                <Label htmlFor={field.name}>{reasonLabel}</Label>
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <Textarea
                                            {...props}
                                            id={field.name}
                                            value={field.state.value}
                                            onBlur={field.handleBlur}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                            rows={4}
                                        />
                                    )}
                                </FieldNotice>
                            </>
                        )}
                    </form.Field>
                    <SubmitNotice {...noticeProps} />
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
                            disabled={isSubmitting || isPending}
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
