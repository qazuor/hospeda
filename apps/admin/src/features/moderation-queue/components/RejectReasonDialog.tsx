/**
 * @file RejectReasonDialog.tsx
 * @description Asks for the reason of a rejection. The reason is required (AC-F2-1.3) and
 * stays written when the decision could not be saved.
 */

import { type FormEvent, type RefObject, useId, useRef } from 'react';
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
import { useModerationReason } from '@/hooks/use-moderation-reason';
import { useTranslations } from '@/hooks/use-translations';

/** The lowest limit among the moderation routes, so any of them accepts the reason. */
const REASON_MAX_LENGTH = 500;

/** Name of the reason field inside the form. */
const REASON_FIELD = 'reason';

interface RejectReasonFormProps {
    readonly isPending: boolean;
    /** Whether the last attempt could not be saved. */
    readonly hasFailed: boolean;
    /** Why it failed, when there is more to say than the generic text. */
    readonly failureMessage?: string;
    readonly onCancel: () => void;
    /** Receives the trimmed reason, never empty. */
    readonly onConfirm: (reason: string) => void;
}

/** Props for {@link RejectReasonDialog}. */
export interface RejectReasonDialogProps extends RejectReasonFormProps {
    readonly open: boolean;
    readonly title: string;
    /** Called when the dialog has closed, to put the focus back. */
    readonly onClosed: () => void;
}

/**
 * Renders the reject dialog. The form lives only while the dialog is open, so every opening
 * starts empty. While the decision is being sent the dialog cannot be closed.
 *
 * @param props - See {@link RejectReasonDialogProps}.
 * @returns The dialog element.
 */
export function RejectReasonDialog({ open, title, onClosed, ...form }: RejectReasonDialogProps) {
    const { t } = useTranslations();
    const formRef = useRef<HTMLFormElement>(null);
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        // The typed reason lives in the form, which only exists while the dialog is open.
        isDirty: () =>
            !form.isPending &&
            formRef.current !== null &&
            new FormData(formRef.current).get(REASON_FIELD) !== '',
        onOpenChange: (next) => {
            if (!next && !form.isPending) form.onCancel();
        }
    });

    return (
        <Dialog
            onOpenChange={handleOpenChange}
            open={open}
        >
            <DialogContent
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    onClosed();
                }}
            >
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>
                        {t('admin-pages.moderationDecision.reasonHelp')}
                    </DialogDescription>
                </DialogHeader>
                <RejectReasonForm
                    {...form}
                    formRef={formRef}
                    onCancel={() => handleOpenChange(false)}
                />
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}

function RejectReasonForm({
    formRef,
    isPending,
    hasFailed,
    failureMessage,
    onCancel,
    onConfirm
}: RejectReasonFormProps & { readonly formRef: RefObject<HTMLFormElement | null> }) {
    const { t } = useTranslations();
    const fieldId = useId();
    const field = useModerationReason<HTMLTextAreaElement>();

    function submit(event: FormEvent): void {
        event.preventDefault();
        const input = field.decide('REJECTED');
        if (input?.reason) onConfirm(input.reason);
    }

    return (
        <form
            className="space-y-3"
            onSubmit={submit}
            ref={formRef}
        >
            <Label htmlFor={fieldId}>{t('admin-pages.moderationDecision.reasonLabel')}</Label>
            <Textarea
                aria-describedby={field.isMissing ? field.errorId : undefined}
                aria-invalid={field.isMissing}
                id={fieldId}
                maxLength={REASON_MAX_LENGTH}
                name={REASON_FIELD}
                onChange={(event) => field.changeReason(event.target.value)}
                readOnly={isPending}
                ref={field.fieldRef}
                rows={4}
                value={field.reason}
            />
            {field.isMissing ? (
                <p
                    className="text-destructive text-sm"
                    id={field.errorId}
                    role="alert"
                >
                    {t('admin-pages.moderationDecision.reasonRequired')}
                </p>
            ) : null}
            {hasFailed ? (
                <p
                    className="text-destructive text-sm"
                    role="alert"
                >
                    {failureMessage ?? t('admin-pages.moderationDecision.failed')}
                </p>
            ) : null}
            <DialogFooter>
                <Button
                    disabled={isPending}
                    onClick={onCancel}
                    type="button"
                    variant="outline"
                >
                    {t('admin-pages.moderationDecision.cancel')}
                </Button>
                <Button
                    disabled={isPending}
                    type="submit"
                    variant="destructive"
                >
                    {t('admin-pages.moderationDecision.reject')}
                </Button>
            </DialogFooter>
        </form>
    );
}
