import { CommercialProposalOutcomeInputSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useRef, useState } from 'react';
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

/** Confirms an answer to the exact version the operator opened. */
export function ProposalAnswerDialog({
    action,
    versionNumber,
    expiredAcceptance,
    onConfirm,
    onClose,
    returnFocus
}: {
    readonly action: 'ACCEPTED' | 'REJECTED' | 'undo';
    readonly versionNumber: number;
    readonly expiredAcceptance: boolean;
    readonly onConfirm: (note: string) => Promise<void>;
    readonly onClose: () => void;
    readonly returnFocus: () => void;
}) {
    const { t } = useTranslations();
    const [busy, setBusy] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const note = useRef<HTMLTextAreaElement>(null);
    const cancel = useRef<HTMLButtonElement>(null);
    const form = useForm({
        defaultValues: { note: '' },
        onSubmit: async ({ value }) => {
            if (
                action !== 'undo' &&
                !CommercialProposalOutcomeInputSchema.safeParse({
                    outcome: action,
                    versionNumber,
                    note: value.note || undefined
                }).success
            ) {
                setInvalid(true);
                note.current?.focus();
                return;
            }
            setBusy(true);
            try {
                await onConfirm(value.note);
            } finally {
                setBusy(false);
            }
        }
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => !busy && form.state.values.note !== '',
        onOpenChange: (open) => {
            if (!open && !busy) onClose();
        }
    });
    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    (action === 'undo' ? cancel.current : note.current)?.focus();
                }}
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    returnFocus();
                }}
                onEscapeKeyDown={(event) => {
                    if (busy) event.preventDefault();
                }}
                onPointerDownOutside={(event) => {
                    if (busy) event.preventDefault();
                }}
            >
                <DialogHeader>
                    <DialogTitle>
                        {t(
                            action === 'undo'
                                ? 'admin-commercial-proposals.answer.undo'
                                : action === 'ACCEPTED'
                                  ? 'admin-commercial-proposals.answer.accept'
                                  : 'admin-commercial-proposals.answer.reject'
                        )}
                    </DialogTitle>
                    <DialogDescription>
                        {t(
                            expiredAcceptance
                                ? 'admin-commercial-proposals.answer.expiredUndo'
                                : 'admin-commercial-proposals.answer.confirmHelp'
                        )}
                    </DialogDescription>
                </DialogHeader>
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!busy) void form.handleSubmit();
                    }}
                >
                    {action !== 'undo' && (
                        <form.Field name="note">
                            {(field) => (
                                <div className="space-y-2">
                                    <Label htmlFor="proposal-answer-note">
                                        {t('admin-commercial-proposals.answer.note')}
                                    </Label>
                                    <Textarea
                                        ref={note}
                                        id="proposal-answer-note"
                                        value={field.state.value}
                                        maxLength={500}
                                        disabled={busy}
                                        aria-invalid={invalid}
                                        aria-describedby={
                                            invalid ? 'proposal-answer-invalid' : undefined
                                        }
                                        onChange={(event) => {
                                            field.handleChange(event.target.value);
                                            setInvalid(false);
                                        }}
                                    />
                                    {invalid && (
                                        <p
                                            id="proposal-answer-invalid"
                                            role="alert"
                                        >
                                            {t('admin-commercial-proposals.answer.noteLimit')}
                                        </p>
                                    )}
                                </div>
                            )}
                        </form.Field>
                    )}
                    <DialogFooter>
                        <Button
                            ref={cancel}
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => handleOpenChange(false)}
                        >
                            {t('admin-commercial-proposals.common.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={busy}
                        >
                            {t('admin-commercial-proposals.common.confirm')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
