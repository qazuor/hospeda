import { useState } from 'react';
import { UnsavedChangesConfirmation } from '@/components/shared/UnsavedChangesGuard';

/** Guard non-save close requests from a controlled form dialog. */
export function useDirtyDialog({
    open,
    isDirty,
    isPending = false,
    onOpenChange
}: {
    /** Whether the guarded dialog is open. */
    readonly open: boolean;
    readonly isDirty: () => boolean;
    /** While a save is in flight the dialog stays open, so that its failure is read. */
    readonly isPending?: boolean;
    readonly onOpenChange: (open: boolean) => void;
}) {
    const [confirmOpen, setConfirmOpen] = useState(false);
    // A save in flight can close the dialog under an open confirmation: drop the
    // question with it, now and for the next time the dialog opens.
    if (!open && confirmOpen) setConfirmOpen(false);

    function handleOpenChange(open: boolean) {
        if (!open && isPending) return;
        if (!open && isDirty()) {
            setConfirmOpen(true);
            return;
        }
        setConfirmOpen(false);
        onOpenChange(open);
    }

    return {
        handleOpenChange,
        confirmDialog: (
            <UnsavedChangesConfirmation
                open={open && confirmOpen}
                stay={() => setConfirmOpen(false)}
                leave={() => {
                    setConfirmOpen(false);
                    onOpenChange(false);
                }}
            />
        )
    };
}
